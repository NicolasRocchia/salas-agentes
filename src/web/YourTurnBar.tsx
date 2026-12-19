import type { Room } from '../shared/types.ts';
import { summarize, yourTurnOf } from './yourTurn.ts';

interface YourTurnBarProps {
  room: Room;
  // Con los archivos a la vista no hace falta anunciarlos.
  reviewing: boolean;
  onOpen: () => void;
}

export function YourTurnBar({ room, reviewing, onOpen }: YourTurnBarProps) {
  const yourTurn = yourTurnOf(room);
  const summary = summarize(reviewing ? { ...yourTurn, files: 0 } : yourTurn);
  if (!summary) return null;
  return (
    <button className="your-turn" onClick={onOpen}>
      <strong>Te toca a vos</strong>
      <bdi className="your-turn-text">{summary}</bdi>
      <span>Ver</span>
    </button>
  );
}
