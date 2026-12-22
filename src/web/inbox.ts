import type { Room } from '../shared/types.ts';
import type { Unread } from './unread.ts';
import { rowSummary } from './yourTurn.ts';

export type GlyphKind = 'turn' | 'running' | 'paused' | 'limit' | 'stopped' | 'unread';

type Listed = Pick<Room, 'id' | 'turn' | 'paused' | 'status'> & Parameters<typeof rowSummary>[0];

// Una sola marca por sala, por lo que más importa: primero lo que te espera, al final lo que solo es novedad.
export function glyphOf(room: Omit<Listed, 'id'>, unread: Unread | null): GlyphKind | null {
  if (rowSummary(room) !== null) return 'turn';
  if (room.turn || room.run?.state === 'running') return 'running';
  if (room.paused) return 'paused';
  if (room.status === 'limit') return 'limit';
  if (room.status === 'stopped') return 'stopped';
  return unread ? 'unread' : null;
}

export const waitingRooms = <T extends Listed>(rooms: T[]): T[] => rooms.filter((room) => rowSummary(room) !== null);

// La que sigue a la actual en el orden de la lista, que no cambia. Si la única que espera es la actual, es esa.
export function nextWaiting(rooms: Listed[], activeId: string | undefined): string | null {
  const from = rooms.findIndex(({ id }) => id === activeId);
  const after = [...rooms.slice(from + 1), ...rooms.slice(0, from + 1)];
  return waitingRooms(after)[0]?.id ?? null;
}

export const describeInbox = (count: number): string =>
  count === 0 ? 'Nada te espera' : `Te toca en ${count === 1 ? '1 sala' : `${count} salas`}`;
