import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { diffLines } from '../shared/diff.ts';
import type { PendingChange } from '../shared/types.ts';
import { Diff, NumberedDiff } from './Diff.tsx';
import { describeProblem } from './problems.ts';
import { describeChange } from './review.ts';
import { useSettledClicks } from './useSettledClicks.ts';
import { useTexts } from './useTexts.ts';

interface ReviewFileProps {
  file: PendingChange;
  isNew: boolean;
  next: string | null;
  token: string;
  blocked: boolean;
  onNext: (path: string) => void;
  onAsk: (() => void) | null;
  onDiscard: () => void;
}

export function ReviewFile({ file, isNew, next, token, blocked, onNext, onAsk, onDiscard }: ReviewFileProps) {
  const texts = useTexts();
  const t = texts.review.file;
  const { path, before, after, conflict, sensitive, committed } = file;
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  // Lleva el token: si los cambios se actualizan, hay que volver a confirmar.
  const [confirming, setConfirming] = useState<string | null>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const ignoreUnsettled = useSettledClicks(actionsRef);

  const keepIt = () => {
    setConfirming(null);
    requestAnimationFrame(() => actionsRef.current?.querySelector<HTMLElement>('.danger')?.focus());
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || confirming !== token) return;
    event.stopPropagation();
    keepIt();
  };

  return (
    <section className="review-file" aria-label={path}>
      <div className="review-file-head">
        <h3 className="mono" tabIndex={-1} title={path}>{path}</h3>
        <div ref={actionsRef} className="review-file-actions" onClickCapture={ignoreUnsettled} onKeyDown={onKeyDown}>
          {confirming === token && (
            <>
              <button className="plain danger" disabled={blocked} aria-label={t.confirmDiscardOf({ path })} onClick={onDiscard}>
                {t.confirmDiscard}
              </button>
              <button className="plain" autoFocus onClick={keepIt}>{t.keep}</button>
            </>
          )}
          {confirming !== token && (
            <>
              {onAsk && <button className="plain" aria-label={t.askOf({ path })} onClick={onAsk}>{t.ask}</button>}
              <button className="plain danger" disabled={blocked} aria-label={t.discardOf({ path })} onClick={() => setConfirming(token)}>
                {t.discard}
              </button>
            </>
          )}
        </div>
      </div>
      <div className="review-detail">
        <p>{describeChange(file)}</p>
        {isNew && <p>{t.addedSince}</p>}
        {conflict && <p className="error">{texts.review.conflict({ reason: describeProblem(texts.errors, conflict) })}</p>}
        {sensitive && <p className="sensitive">{t.sensitive}</p>}
        {committed !== null && (
          <details>
            <summary className="sensitive">{t.committed}</summary>
            <Diff before={committed} after={after} />
          </details>
        )}
      </div>
      {before === '' && after === '' ? <p className="review-detail">{t.empty}</p> : <NumberedDiff lines={lines} />}
      {next !== null && (
        <p className="review-next"><button className="secondary" title={next} onClick={() => onNext(next)}>{t.next({ path: next })}</button></p>
      )}
    </section>
  );
}
