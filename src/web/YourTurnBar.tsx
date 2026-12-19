import type { Room } from '../shared/types.ts';
import { summarize, yourTurnOf } from './yourTurn.ts';

export function YourTurnBar({ room, onOpen }: { room: Room; onOpen: () => void }) {
  const summary = summarize(yourTurnOf(room));
  if (!summary) return null;
  return (
    <button className="your-turn" onClick={onOpen}>
      <strong>Te toca a vos</strong>
      <bdi className="your-turn-text">{summary}</bdi>
      <span>Ver</span>
    </button>
  );
}
