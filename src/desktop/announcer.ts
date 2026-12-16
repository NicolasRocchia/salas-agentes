import { HUMAN_ID } from '../server/db.ts';
import type { Rooms } from '../server/rooms.ts';

export interface Announcement {
  roomId: string;
  title: string;
  body: string;
}

const MAX_BODY_CHARS = 200;

export function watchRooms(rooms: Rooms, announce: (announcement: Announcement) => void): () => void {
  const running = new Map<string, string>();
  let stopped = false;

  const finish = (roomId: string) => {
    if (stopped || !running.has(roomId)) return;
    const { name, status, turn } = rooms.find(roomId);
    // Si ya empezó el turno de otro agente, la charla sigue.
    if (turn) return;
    const last = running.get(roomId)!;
    running.delete(roomId);
    if (status === 'stopped') return;
    announce({
      roomId,
      title: status === 'limit' ? `${name}: llegó al tope de mensajes` : name,
      body: last.length > MAX_BODY_CHARS ? `${last.slice(0, MAX_BODY_CHARS)}…` : last,
    });
  };

  const unsubscribe = rooms.subscribe((notice) => {
    if (notice.type === 'room') {
      const { id, turn } = notice.room;
      if (turn && !running.has(id)) running.set(id, 'Los agentes terminaron.');
      else if (!turn && running.has(id)) setImmediate(finish, id);
      return;
    }
    const { roomId, type, author, authorName, body } = notice.event;
    if (!running.has(roomId) || !body) return;
    if (type === 'message' && author !== HUMAN_ID) running.set(roomId, `${authorName}: ${body}`);
    else if (type === 'error') running.set(roomId, body);
  });

  return () => {
    stopped = true;
    unsubscribe();
  };
}
