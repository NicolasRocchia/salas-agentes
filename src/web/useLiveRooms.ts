import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, Room, RoomEvent, ServerMessage } from '../shared/types.ts';
import { fetchRooms } from './api.ts';
import { mergeRoomSnapshot } from './roomSnapshot.ts';

const RECONNECT_MS = 1000;

type EventsByRoom = Record<string, RoomEvent[]>;

function mergeRooms(current: Room[] | null, incoming: Room[]): Room[] {
  const byId = new Map([...(current ?? []), ...incoming].map((room) => [room.id, room]));
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function useLiveRooms() {
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [eventsByRoom, setEventsByRoom] = useState<EventsByRoom>({});
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const lastSeqRef = useRef(new Map<string, number>());

  const addRooms = useCallback(
    (incoming: Room[]) => setRooms((current) => mergeRooms(current, incoming)),
    [],
  );

  useEffect(() => {
    let disposed = false;
    let retry: number | undefined;

    const receiveEvents = (roomId: string, events: RoomEvent[]) => {
      const lastSeq = lastSeqRef.current.get(roomId) ?? 0;
      const fresh = events.filter((event) => event.seq > lastSeq);
      lastSeqRef.current.set(roomId, fresh.at(-1)?.seq ?? lastSeq);
      setEventsByRoom((current) => ({ ...current, [roomId]: [...(current[roomId] ?? []), ...fresh] }));
    };

    const connect = () => {
      const socket = new WebSocket(`ws://${location.host}/ws`);
      socketRef.current = socket;
      let loadingSnapshot = true;
      const liveWhileLoading = new Map<string, Room>();

      socket.onopen = async () => {
        try {
          const loaded = await fetchRooms();
          if (disposed || socket !== socketRef.current || socket.readyState !== WebSocket.OPEN) return;
          addRooms(mergeRoomSnapshot(loaded, liveWhileLoading));
          loadingSnapshot = false;
          liveWhileLoading.clear();
          setConnected(true);
        } catch {
          socket.close();
        }
      };
      socket.onmessage = ({ data }) => {
        if (disposed || socket !== socketRef.current) return;
        const message: ServerMessage = JSON.parse(data);
        if (message.type === 'room') {
          if (loadingSnapshot) liveWhileLoading.set(message.room.id, message.room);
          addRooms([message.room]);
        }
        else if (message.type === 'events') receiveEvents(message.roomId, message.events);
        else console.error(message.message);
      };
      socket.onclose = () => {
        if (disposed) return;
        setConnected(false);
        retry = window.setTimeout(connect, RECONNECT_MS);
      };
    };

    connect();
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      socketRef.current?.close();
    };
  }, [addRooms]);

  const subscribe = useCallback((roomId: string) => {
    const message: ClientMessage = {
      type: 'subscribe',
      roomId,
      since: lastSeqRef.current.get(roomId) ?? 0,
    };
    socketRef.current?.send(JSON.stringify(message));
  }, []);

  return { rooms, eventsByRoom, connected, addRooms, subscribe };
}
