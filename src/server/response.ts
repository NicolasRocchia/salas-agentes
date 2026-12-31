import { wholeFrom, wholeWithin } from '../shared/formats.ts';

// Codex recorta el medio de lo que pasa de 10.000 tokens, que cuenta como bytes / 4 del texto serializado dos veces.
export const MAX_RESPONSE_BYTES = 36_000;
// Lugar para los campos que rodean al contenido.
export const ENVELOPE_BYTES = 1_500;

export const sizeOf = (value: unknown) => Buffer.byteLength(JSON.stringify(JSON.stringify(value)));

export function fitText(text: string, maxBytes: number, keep: 'start' | 'end' = 'start'): string {
  if (sizeOf(text) <= maxBytes) return text;
  const take = (length: number) => (keep === 'start' ? text.slice(0, length) : text.slice(text.length - length));
  let fits = 0;
  let over = Math.min(text.length, maxBytes) + 1;
  while (over - fits > 1) {
    const middle = Math.floor((fits + over) / 2);
    if (sizeOf(take(middle)) <= maxBytes) fits = middle;
    else over = middle;
  }
  return keep === 'start' ? wholeWithin(text, fits) : wholeFrom(text, text.length - fits);
}
