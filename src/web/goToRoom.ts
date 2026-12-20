import type { Room } from '../shared/types.ts';
import { fold, foldQuery } from './search.ts';
import type { Unread } from './unread.ts';
import { rowSummary } from './yourTurn.ts';

export function roomsToGo(rooms: Room[], activeId: string | undefined, unread: Record<string, Unread | null>, typed: string): Room[] {
  const query = foldQuery(typed);
  const rank = (room: Room) => (room.id === activeId ? 3 : rowSummary(room) ? 0 : unread[room.id] ? 1 : 2);
  return rooms
    .filter(({ name }) => fold(name).text.includes(query))
    .toSorted((one, other) => rank(one) - rank(other) || other.lastMessageSeq - one.lastMessageSeq);
}

export function describeRoomsFound(count: number): string {
  if (count === 0) return 'No hay salas con ese nombre';
  return count === 1 ? '1 sala' : `${count} salas`;
}
