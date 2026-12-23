import { useLayoutEffect, useRef } from 'react';
import type { Room } from '../shared/types.ts';
import { focusFirst, ROOM_START } from './focus.ts';
import { useTexts } from './useTexts.ts';
import { summarize, yourTurnOf } from './yourTurn.ts';

interface YourTurnBarProps {
  room: Room;
  // Con los archivos a la vista no hace falta anunciarlos.
  reviewing: boolean;
  hidden: boolean;
  onOpen: () => void;
}

export function YourTurnBar({ room, reviewing, hidden, onOpen }: YourTurnBarProps) {
  const t = useTexts().yourTurn;
  const yourTurn = yourTurnOf(room);
  const summary = hidden ? '' : summarize(reviewing ? { ...yourTurn, files: 0 } : yourTurn);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Se mira antes de que React quite el botón: después, el foco ya se perdió.
  const focused = buttonRef.current !== null && buttonRef.current === document.activeElement;

  useLayoutEffect(() => {
    if (focused && !summary) focusFirst([ROOM_START]);
  }, [summary]);

  if (!summary) return null;
  return (
    <button ref={buttonRef} className="your-turn" onClick={onOpen}>
      <strong>{t.title}</strong>
      <bdi className="your-turn-text">{summary}</bdi>
      <span>{t.open}</span>
    </button>
  );
}
