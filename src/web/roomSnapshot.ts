import type { Room } from '../shared/types.ts';

// Mientras llega la foto HTTP, el socket puede haber publicado estados más nuevos.
export function mergeRoomSnapshot(snapshot: Room[], live: ReadonlyMap<string, Room>): Room[] {
  return [...new Map([...snapshot.map((room) => [room.id, room] as const), ...live]).values()];
}
