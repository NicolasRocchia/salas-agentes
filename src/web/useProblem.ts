import { useState } from 'react';
import type { Texts } from '../shared/texts/index.ts';
import { tell } from './api.ts';
import { useTexts } from './useTexts.ts';

// Nunca una frase ya escrita: de un pedido fallido se guarda el error, y de un aviso propio, cómo decirlo. Así lo que ya está a la vista cambia con el idioma.
export type Kept = '' | { error: unknown } | { say: (texts: Texts) => string };

export const shown = (t: Texts, kept: Kept): string => (kept === '' ? '' : 'say' in kept ? kept.say(t) : tell(t, kept.error));

export function useProblem(): readonly [string, (problem: Kept) => void] {
  const t = useTexts();
  const [kept, keep] = useState<Kept>('');
  return [shown(t, kept), keep];
}
