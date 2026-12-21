import { HUMAN_ID, SYSTEM_ID } from '../server/db.ts';
import type { Rooms } from '../server/rooms.ts';
import type { ActiveTurn, RoomEvent } from '../shared/types.ts';

export interface Announcement {
  roomId: string;
  replaces: string;
  needsPerson: boolean;
  title: string;
  body: string;
}

interface Chat {
  turn: ActiveTurn;
  last: string;
  lastAnnounced: boolean;
}

const MAX_BODY_CHARS = 200;
const MAX_READ_CHARS = 2_000;

export function plainText(markdown: string): string {
  return markdown
    .slice(0, MAX_READ_CHARS)
    .replace(/^ {0,3}(?:```.*|#{1,6} +|> ?|[-*+] +)/gm, '')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/(\*\*|~~|`)(.+?)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim();
}

function excerpt(markdown: string): string {
  const characters = [...plainText(markdown)];
  return characters.length > MAX_BODY_CHARS ? `${characters.slice(0, MAX_BODY_CHARS).join('')}…` : characters.join('');
}

export function watchRooms(rooms: Rooms, announce: (announcement: Announcement) => void): () => void {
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
    announce({ roomId, replaces: roomId, needsPerson: false, title: name, body: excerpt(last) });
  };

  const announceEvent = (event: RoomEvent) => {
    const { roomId, type, author, authorName, body, ask, blind } = event;
    const { name, participants, metasala } = rooms.find(roomId);
    // Lo que se dice en una mesa ya baja a la sala privada: avisar acá lo duplicaría.
    if (metasala) return;
    if (type === 'raise_request') {
      announce({ roomId, replaces: `${roomId} propuesta de ${author}`, needsPerson: true, title: `${authorName} propone mandar a la mesa`, body: `${excerpt(body ?? '')}\n${name}` });
      return;
    }
    if (type === 'run_request') {
      announce({ roomId, replaces: `${roomId} corrida`, needsPerson: true, title: `${authorName} pide permiso para correr un comando`, body: name });
      return;
    }
    const isExternal = participants.some(({ id, adapter }) => id === author && adapter === 'external');
    if (ask) {
      const replaces = `${roomId} pedido de ${author}`;
      announce({ roomId, replaces, needsPerson: true, title: `${authorName} te pide algo`, body: blind ? name : `${ask}\n${name}` });
    } else if (isExternal && rooms.isFirstReply(event)) {
      announce({ roomId, replaces: roomId, needsPerson: false, title: `${authorName} escribió`, body: `${name}\n${excerpt(body ?? '')}` });
    }
  };

  const announceLimit = ({ roomId, body }: RoomEvent) => {
    const chat = running.get(roomId);
    const { name } = rooms.find(roomId);
    const last = excerpt(chat?.last ?? body ?? '');
    announce({ roomId, replaces: roomId, needsPerson: false, title: `${name}: llegó al tope de mensajes`, body: last });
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
      else if (turn) running.set(id, { turn, last: 'Los agentes terminaron.', lastAnnounced: false });
      else if (chat) setImmediate(finish, id);
      return;
    }
    const { event } = notice;
    if (event.author === HUMAN_ID) return;
    const chat = running.get(event.roomId);
    if (chat) follow(chat, event);
    if (event.type === 'message' || event.type === 'run_request' || event.type === 'raise_request') announceEvent(event);
    else if (event.type === 'pause' && event.author === SYSTEM_ID) announceLimit(event);
  });

  return () => {
    stopped = true;
    unsubscribe();
  };
}
