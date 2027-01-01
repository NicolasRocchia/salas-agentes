import { HUMAN_ID, SYSTEM_ID } from '../server/db.ts';
import type { Rooms } from '../server/rooms.ts';
import { firstVisible, wholeWithin } from '../shared/formats.ts';
import { texts } from '../shared/texts/index.ts';
import type { ActiveTurn, EventType, RoomEvent } from '../shared/types.ts';

export interface Announcement {
  roomId: string;
  replaces: string;
  needsPerson: boolean;
  title: string;
  body: string;
}

interface Chat {
  turn: ActiveTurn;
  last: string | null;
  lastAnnounced: boolean;
}

const ANNOUNCED = new Set<EventType>(['message', 'run_request', 'raise_request', 'repo_ready']);
const MAX_BODY_CHARS = 200;
const MAX_READ_CHARS = 2_000;

export function plainText(markdown: string): string {
  return wholeWithin(markdown, MAX_READ_CHARS)
    .replace(/^ {0,3}(?:```.*|#{1,6} +|> ?|[-*+] +)/gm, '')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/(\*\*|~~|`)(.+?)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim();
}

function excerpt(markdown: string): string {
  const plain = plainText(markdown);
  const shown = firstVisible(plain, MAX_BODY_CHARS);
  return shown.length < plain.length ? `${shown}…` : plain;
}

export function watchRooms(rooms: Pick<Rooms, 'find' | 'subscribe' | 'isFirstReply'>, announce: (announcement: Announcement) => void): () => void {
  const running = new Map<string, Chat>();
  let stopped = false;

  const finish = (roomId: string) => {
    if (stopped || !running.has(roomId)) return;
    const { name, status, turn } = rooms.find(roomId);
    // Si ya empezó el turno de otro agente, la charla sigue.
    if (turn) return;
    const { last, lastAnnounced } = running.get(roomId)!;
    running.delete(roomId);
    if (status === 'stopped' || lastAnnounced) return;
    announce({ roomId, replaces: roomId, needsPerson: false, title: name, body: excerpt(last ?? texts().desktop.notices.ended) });
  };

  const announceEvent = (event: RoomEvent) => {
    const { roomId, type, author, authorName, body, ask, blind } = event;
    const { name, participants, metasala, changesMark } = rooms.find(roomId);
    // Lo que se dice en una mesa ya baja a la sala privada: avisar acá lo duplicaría.
    if (metasala) return;
    const { notices } = texts().desktop;
    if (type === 'raise_request') {
      announce({ roomId, replaces: `${roomId} propuesta de ${author}`, needsPerson: true, title: notices.raise({ name: authorName }), body: `${excerpt(body ?? '')}\n${name}` });
      return;
    }
    if (type === 'run_request') {
      announce({ roomId, replaces: `${roomId} corrida`, needsPerson: true, title: notices.run({ name: authorName }), body: name });
      return;
    }
    if (type === 'repo_ready') {
      if (changesMark?.state !== 'ready') return;
      announce({ roomId, replaces: `${roomId} cambios`, needsPerson: true, title: notices.ready({ name: authorName }), body: `${changesMark.note}\n${name}` });
      const chat = running.get(roomId);
      if (chat?.turn.agentId === author) chat.lastAnnounced = true;
      return;
    }
    const isExternal = participants.some(({ id, adapter }) => id === author && adapter === 'external');
    if (ask) {
      const replaces = `${roomId} pedido de ${author}`;
      announce({ roomId, replaces, needsPerson: true, title: notices.ask({ name: authorName }), body: blind ? name : `${ask}\n${name}` });
    } else if (isExternal && rooms.isFirstReply(event)) {
      announce({ roomId, replaces: roomId, needsPerson: false, title: notices.wrote({ name: authorName }), body: `${name}\n${excerpt(body ?? '')}` });
    }
  };

  const announceLimit = ({ roomId, body }: RoomEvent) => {
    const chat = running.get(roomId);
    const { name } = rooms.find(roomId);
    const { notices } = texts().desktop;
    const last = chat ? (chat.last ?? notices.ended) : (body ?? '');
    announce({ roomId, replaces: roomId, needsPerson: false, title: notices.limit({ room: name }), body: excerpt(last) });
    if (chat) chat.lastAnnounced = true;
  };

  const follow = (chat: Chat, { type, author, authorName, body, ask }: RoomEvent) => {
    if (type === 'error' && body) {
      chat.last = body;
      chat.lastAnnounced = false;
    } else if (author === chat.turn.agentId && (type === 'message' || type === 'run_request')) {
      if (type === 'message' && body) chat.last = `${authorName}: ${body}`;
      chat.lastAnnounced = Boolean(ask) || type === 'run_request';
    }
  };

  const unsubscribe = rooms.subscribe((notice) => {
    if (notice.type === 'room') {
      const { id, turn } = notice.room;
      const chat = running.get(id);
      if (turn && chat) chat.turn = turn;
      else if (turn) running.set(id, { turn, last: null, lastAnnounced: false });
      else if (chat) setImmediate(finish, id);
      return;
    }
    const { event } = notice;
    if (event.author === HUMAN_ID) return;
    const chat = running.get(event.roomId);
    if (chat) follow(chat, event);
    if (ANNOUNCED.has(event.type)) announceEvent(event);
    else if (event.type === 'pause' && event.author === SYSTEM_ID) announceLimit(event);
  });

  return () => {
    stopped = true;
    unsubscribe();
  };
}
