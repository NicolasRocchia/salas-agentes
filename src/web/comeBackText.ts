import { texts } from '../shared/texts/index.ts';
import type { Room } from '../shared/types.ts';

export function comeBackText({ id, name: room }: Pick<Room, 'id' | 'name'>, name: string): string {
  const { enter, listen, trouble } = texts().comeBackText;
  return `${enter({ room, id, name })}\n${listen}\n\n${trouble}`;
}
