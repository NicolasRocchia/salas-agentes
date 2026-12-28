export interface DiffLine {
  kind: 'same' | 'added' | 'removed' | 'gap';
  text: string;
  // La línea en el archivo nuevo: lo que se quitó y los saltos no tienen.
  number: number | null;
  // Es la última línea de su texto y no termina en salto de línea, cuando el otro texto sí.
  unfinished?: true;
}

type Line = Pick<DiffLine, 'kind' | 'text'>;

// Ninguna línea trae un salto: al final de una, la distingue de otra con el mismo texto.
const UNFINISHED = '\n';
const MAX_CELLS = 4_000_000;
const CONTEXT_LINES = 2;

function compare(before: string[], after: string[]): Line[] {
  const removed = before.map((text): Line => ({ kind: 'removed', text }));
  const added = after.map((text): Line => ({ kind: 'added', text }));
  if (before.length * after.length > MAX_CELLS) return [...removed, ...added];

  const width = after.length + 1;
  const common = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i * width + j] =
        before[i] === after[j]
          ? common[(i + 1) * width + j + 1]! + 1
          : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
    }
  }
  const lines: Line[] = [];
  let [i, j] = [0, 0];
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      lines.push({ kind: 'same', text: before[i]! });
      i++;
      j++;
    } else if (common[(i + 1) * width + j]! >= common[i * width + j + 1]!) lines.push(removed[i++]!);
    else lines.push(added[j++]!);
  }
  return [...lines, ...removed.slice(i), ...added.slice(j)];
}

const toLines = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));

export function diffLines(beforeText: string, afterText: string): DiffLine[] {
  const before = toLines(beforeText);
  const after = toLines(afterText);
  if (before.length > 0 && after.length > 0 && beforeText.endsWith('\n') !== afterText.endsWith('\n')) {
    const unfinished = beforeText.endsWith('\n') ? after : before;
    unfinished.push(`${unfinished.pop()}${UNFINISHED}`);
  }
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end++;

  const same = (text: string): Line => ({ kind: 'same', text });
  let number = 0;
  const lines = [
    ...before.slice(0, start).map(same),
    ...compare(before.slice(start, before.length - end), after.slice(start, after.length - end)),
    ...before.slice(before.length - end).map(same),
  ].map(({ kind, text }): DiffLine => {
    const line = { kind, text, number: kind === 'removed' ? null : ++number };
    return text.endsWith(UNFINISHED) ? { ...line, text: text.slice(0, -UNFINISHED.length), unfinished: true } : line;
  });
  const visible = lines.map((_, index) =>
    lines.slice(Math.max(0, index - CONTEXT_LINES), index + CONTEXT_LINES + 1).some(({ kind }) => kind !== 'same'),
  );
  return lines.flatMap((line, index) => {
    if (visible[index]) return [line];
    return index === 0 || visible[index - 1] ? [{ kind: 'gap', text: '⋯', number: null } as const] : [];
  });
}
