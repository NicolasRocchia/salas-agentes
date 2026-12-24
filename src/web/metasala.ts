import { texts } from '../shared/texts/index.ts';
import type { Room, RoomEvent } from '../shared/types.ts';
import { fromAgent } from './unread.ts';

export type View = 'room' | 'metasala';

export interface Views {
  room: RoomEvent[];
  metasala: RoomEvent[];
}

export const isLinked = ({ participants }: Pick<Room, 'participants'>): boolean =>
  participants.some(({ guest, convenes }) => guest && convenes);

// since: desde qué evento la sala está en su mesa actual. Lo que se dijo en una anterior no se muestra en esta.
export function viewsOf(events: RoomEvent[], since: number): Views {
  const echoed = new Set(events.map(({ metasala }) => metasala?.echoOf));
  const waiting = ({ raise, seq }: RoomEvent) => raise !== null && !echoed.has(seq);
  return {
    room: events.filter(({ metasala, raise }) => !metasala && raise?.request !== null),
    metasala: events.filter((event) => event.seq > since && (event.metasala || waiting(event))),
  };
}

export const waitingNote = ({ body }: RoomEvent): string => texts().chat.notices.waitingMesa({ text: body ?? '' });

export type Seen = Record<View, number>;

export const hasNew = (events: RoomEvent[], seen: number): boolean =>
  events.some((event) => fromAgent(event) && event.seq > seen);

// La sala tiene un solo cursor de lectura: avanza hasta donde no queda nada sin ver en ninguna de las dos pestañas.
export function readUpTo(views: Views, seen: Seen): number | null {
  const firstUnseen = (view: View) => views[view].find((event) => fromAgent(event) && event.seq > seen[view])?.seq ?? Infinity;
  const limit = Math.min(firstUnseen('room'), firstUnseen('metasala'));
  const read = [...views.room, ...views.metasala].filter((event) => fromAgent(event) && event.seq < limit).map(({ seq }) => seq);
  return read.length > 0 ? Math.max(...read) : null;
}

// Sin mesa lo que se mira es la sala, y tiene que quedar visto: si no, al entrar a una mesa su pestaña avisa de mensajes ya leídos.
export function lookedAt(views: Views | null, view: View, seen: Seen, upTo: number): { seen: Seen; read: number | null } {
  const shown = views ? view : 'room';
  const now = seen[shown] >= upTo ? seen : { ...seen, [shown]: upTo };
  return { seen: now, read: views ? readUpTo(views, now) : upTo };
}
