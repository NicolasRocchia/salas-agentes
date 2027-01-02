import { useState, type MouseEvent, type RefObject } from 'react';
import { isSecondClick } from './clicks.ts';
import { useSettling } from './useSettledClicks.ts';

// Los botones con data-commits no atienden un clic que pudo ir a otra cosa, y la pantalla lo dice.
export function useCommitGuard(listRef: RefObject<HTMLElement | null>, version: string) {
  const isSettled = useSettling(listRef, version);
  const [ignored, setIgnored] = useState<Element | null>(null);
  const guard = (event: MouseEvent) => {
    const button = (event.target as Element).closest('[data-commits]');
    const taken = isSettled() || !button;
    if (!taken) {
      event.stopPropagation();
      // Un botón de envío manda el formulario aunque el clic no siga.
      event.preventDefault();
    }
    if (taken || !isSecondClick(event)) setIgnored(taken ? null : button);
  };
  return { guard, ignored };
}
