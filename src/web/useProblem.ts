import { useState } from 'react';
import { tell } from './api.ts';
import { useTexts } from './useTexts.ts';

// De un pedido fallido se guarda el error y no su frase: así lo que ya está a la vista cambia con el idioma.
export type Kept = string | { error: unknown };

export function useProblem(): readonly [string, (problem: Kept) => void] {
  const t = useTexts();
  const [kept, keep] = useState<Kept>('');
  return [typeof kept === 'string' ? kept : tell(t, kept.error), keep];
}
