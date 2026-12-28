import { memo, useMemo } from 'react';
import { diffLines, type DiffLine } from '../shared/diff.ts';
import { useTexts } from './useTexts.ts';

const SIGNS: Record<DiffLine['kind'], string> = { same: ' ', added: '+', removed: '−', gap: ' ' };

const isEqual = (lines: DiffLine[]) => lines.every(({ kind }) => kind === 'same' || kind === 'gap');

export function Diff({ before, after }: { before: string; after: string }) {
  const t = useTexts().diff;
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  if (isEqual(lines)) return <p className="muted">{t.same}</p>;
  return (
    <div className="diff" tabIndex={0} role="region" aria-label={t.label}>
      {lines.map((line, index) => (
        <div key={index} className={line.kind}>{SIGNS[line.kind]} {line.text}</div>
      ))}
    </div>
  );
}

// Sin barra propia: la que se desplaza es la pantalla que lo contiene.
export const NumberedDiff = memo(function NumberedDiff({ lines }: { lines: DiffLine[] }) {
  const t = useTexts().diff;
  if (isEqual(lines)) return <p className="muted">{t.same}</p>;
  return (
    <div className="diff numbered">
      {lines.map(({ kind, text, number }, index) => (
        <div key={index} className={kind}>
          <span className="line-number" aria-hidden="true">{number}</span>
          <span className="line-sign">{SIGNS[kind]}</span>
          <span>{text}</span>
        </div>
      ))}
    </div>
  );
});
