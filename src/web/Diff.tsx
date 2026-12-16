import { useMemo } from 'react';
import { diffLines, type DiffLine } from '../shared/diff.ts';

const SIGNS: Record<DiffLine['kind'], string> = { same: ' ', added: '+', removed: '−', gap: ' ' };

export function Diff({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  if (lines.every(({ kind }) => kind === 'same' || kind === 'gap')) {
    return <p className="muted">No hay líneas distintas.</p>;
  }
  return (
    <div className="diff" tabIndex={0} role="region" aria-label="Diferencia">
      {lines.map((line, index) => (
        <div key={index} className={line.kind}>{SIGNS[line.kind]} {line.text}</div>
      ))}
    </div>
  );
}
