export interface Folded {
  text: string;
  // Dónde empieza cada carácter en el texto original; null cuando coinciden uno a uno.
  at: number[] | null;
}

const MARKS = /\p{M}/gu;
const HAS_MARKS = /\p{M}/u;
const plain = (text: string) => text.normalize('NFD').replace(MARKS, '').toLowerCase().replace(/\s/g, ' ');

export function fold(text: string): Folded {
  const whole = plain(text);
  if (whole.length === text.length && !HAS_MARKS.test(text)) return { text: whole, at: null };
  let folded = '';
  const at: number[] = [];
  let offset = 0;
  for (const character of text) {
    const piece = plain(character);
    for (let unit = 0; unit < piece.length; unit++) at.push(offset);
    folded += piece;
    offset += character.length;
  }
  at.push(offset);
  return { text: folded, at };
}

export const foldQuery = (query: string) => fold(query).text.trim().replace(/ +/g, ' ');

export function matchesIn(text: string, query: string, limit = Infinity): number[] {
  const starts: number[] = [];
  if (!query) return starts;
  for (let start = text.indexOf(query); start !== -1 && starts.length < limit; start = text.indexOf(query, start + query.length)) starts.push(start);
  return starts;
}

export function nearest(results: number[], current: number | null): number | null {
  if (current === null) return results.at(-1) ?? null;
  return results.findLast((seq) => seq <= current) ?? results.at(-1) ?? null;
}

export function closestFirst(results: number[], current: number | null): number[] {
  const from = current ?? results.at(-1) ?? 0;
  return results.toSorted((a, b) => Math.abs(a - from) - Math.abs(b - from));
}

export function step(results: number[], current: number | null, towards: 'older' | 'newer'): number | null {
  if (current === null) return results.at(-1) ?? null;
  return towards === 'older'
    ? (results.findLast((seq) => seq < current) ?? results.at(-1) ?? null)
    : (results.find((seq) => seq > current) ?? results[0] ?? null);
}

export function describeResults(results: number[], current: number | null): string {
  if (results.length === 0) return 'No aparece en esta sala.';
  const place = current === null ? -1 : results.indexOf(current);
  if (place !== -1) return `${place + 1} de ${results.length}`;
  return results.length === 1 ? '1 mensaje' : `${results.length} mensajes`;
}
