import { texts } from '../shared/texts/index.ts';

export interface Folded {
  text: string;
  // Dónde empieza cada carácter en el texto original; null cuando coinciden uno a uno.
  at: number[] | null;
}

const MARKS = /\p{M}/gu;
const HAS_MARKS = /\p{M}/u;
const HAS_GAPS = /\s\s/;
const plain = (text: string) => text.normalize('NFD').replace(MARKS, '').toLowerCase().replace(/\s+/g, ' ');

export function fold(text: string): Folded {
  const whole = plain(text);
  if (whole.length === text.length && !HAS_MARKS.test(text) && !HAS_GAPS.test(text)) return { text: whole, at: null };
  let folded = '';
  const at: number[] = [];
  let offset = 0;
  for (const character of text) {
    const plainCharacter = plain(character);
    const piece = plainCharacter === ' ' && folded.endsWith(' ') ? '' : plainCharacter;
    for (let unit = 0; unit < piece.length; unit++) at.push(offset);
    folded += piece;
    offset += character.length;
  }
  at.push(offset);
  return { text: folded, at };
}

export function append(text: string, next: string): { text: string; start: number } {
  const start = text.endsWith(' ') && next.startsWith(' ') ? text.length - 1 : text.length;
  return { text: text.slice(0, start) + next, start };
}

export const foldQuery = (query: string) => fold(query).text.trim();

export function matchesIn(text: string, query: string, limit = Infinity): number[] {
  const starts: number[] = [];
  if (!query) return starts;
  for (let start = text.indexOf(query); start !== -1 && starts.length < limit; start = text.indexOf(query, start + query.length)) starts.push(start);
  return starts;
}

export const bySeq = <Marked extends { dataset: { seq?: string } }>(marked: Iterable<Marked>): Map<number, Marked> =>
  new Map(Array.from(marked, (item) => [Number(item.dataset.seq), item]));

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
  const t = texts().roomSearch;
  const place = current === null ? -1 : results.indexOf(current);
  if (place !== -1) return t.place({ place: place + 1, total: results.length });
  return t.found({ count: results.length });
}
