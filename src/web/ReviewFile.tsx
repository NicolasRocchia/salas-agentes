import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { diffLines } from '../shared/diff.ts';
import type { PendingChange } from '../shared/types.ts';
import { isSecondClick } from './clicks.ts';
import { Diff, NumberedDiff } from './Diff.tsx';
import { describeProblem } from './problems.ts';
import { countLines, describeChange, splitPath, whyLook } from './review.ts';
import { useSettledClicks } from './useSettledClicks.ts';
import { useTexts } from './useTexts.ts';

interface ReviewFileProps {
  file: PendingChange;
  isNew: boolean;
  open: boolean;
  found: boolean;
  token: string;
  blocked: boolean;
  onToggle: () => void;
  onAsk: (() => void) | null;
  onDiscard: () => void;
}

export function ReviewFile({ file, isNew, open, found, token, blocked, onToggle, onAsk, onDiscard }: ReviewFileProps) {
  const texts = useTexts();
  const t = texts.review.file;
  const { path, before, after, conflict, sensitive, committed } = file;
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  const { added, removed } = useMemo(() => countLines(lines), [lines]);
  // Lleva el token: si los cambios se actualizan, hay que volver a confirmar.
  const [confirming, setConfirming] = useState<string | null>(null);
  if (!open && confirming !== null) setConfirming(null);
  const sectionRef = useRef<HTMLElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const ignoreUnsettled = useSettledClicks(actionsRef);
  const wasOpenRef = useRef(open);
  const { folder, name } = splitPath(path);
  const notes = [...(isNew ? [t.added] : []), ...whyLook(file)];

  useLayoutEffect(() => {
    const section = sectionRef.current!;
    const closed = wasOpenRef.current && !open;
    wasOpenRef.current = open;
    // Plegar un archivo largo desde su encabezado fijo dejaría a la vista otro, varios más abajo.
    if (closed && section.getBoundingClientRect().top < section.parentElement!.getBoundingClientRect().top) {
      section.scrollIntoView({ block: 'start' });
    }
  }, [open]);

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
    <section ref={sectionRef} className={found ? 'review-file found' : 'review-file'} aria-label={path}>
      <div className="review-file-head">
        <button className="review-toggle" aria-expanded={open} title={path} onClick={(event) => !isSecondClick(event) && onToggle()}>
          <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4">
            <path d="M3.5 1.5 7 5 3.5 8.5" />
          </svg>
          <span className="review-path"><span><bdi dir="ltr">{folder}</bdi></span><span>{name}</span></span>
          <span className="review-about">{!open && file.reason}</span>
          {!open && notes.length > 0 && <span className={conflict ? 'review-notes danger' : 'review-notes sensitive'}>{notes.join(' · ')}</span>}
          <span className="review-count"><span>+{added}</span> <span>−{removed}</span></span>
        </button>
        <div ref={actionsRef} className="review-file-actions" onClickCapture={ignoreUnsettled} onKeyDown={onKeyDown}>
          {open && confirming === token && (
            <>
              <button className="plain danger" disabled={blocked} aria-label={t.confirmDiscardOf({ path })} onClick={onDiscard}>
                {t.confirmDiscard}
              </button>
              <button className="plain" autoFocus onClick={keepIt}>{t.keep}</button>
            </>
          )}
          {open && confirming !== token && (
            <>
              {onAsk && <button className="plain" aria-label={t.askOf({ path })} onClick={onAsk}>{t.ask}</button>}
              <button
                className="plain danger"
                disabled={blocked}
                aria-label={t.discardOf({ path })}
                onClick={() => setConfirming(token)}
              >
                {t.discard}
              </button>
            </>
          )}
        </div>
      </div>
      {open && (
        <>
          <div className="review-detail">
            <p className="review-full-path mono">{path}</p>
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
        </>
      )}
    </section>
  );
}
