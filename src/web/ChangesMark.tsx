import type { Room } from '../shared/types.ts';
import { useNow } from './useNow.ts';
import { describeMark } from './yourTurn.ts';

export function ChangesMark({ room }: { room: Room }) {
  const state = describeMark(room, useNow());
  if (!state) return null;
  return (
    <p className="changes-mark">
      {room.changesMark?.note && <bdi>{room.changesMark.note}</bdi>}
      <span className="muted">{state}</span>
    </p>
  );
}
