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
  token: string;
  blocked: boolean;
  onToggle: () => void;
  onAsk: (() => void) | null;
  onDiscard: () => void;
}

export function ReviewFile({ file, isNew, open, token, blocked, onToggle, onAsk, onDiscard }: ReviewFileProps) {
  const texts = useTexts();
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
  const notes = [...(isNew ? ['Se sumó'] : []), ...whyLook(file)];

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
    <section ref={sectionRef} className="review-file" aria-label={path}>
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
              <button className="plain danger" disabled={blocked} aria-label={`Sí, descartar los cambios de ${path}`} onClick={onDiscard}>
                Sí, descartar
              </button>
              <button className="plain" autoFocus onClick={keepIt}>Volver</button>
            </>
          )}
          {open && confirming !== token && (
            <>
              {onAsk && <button className="plain" aria-label={`Pedir un ajuste en ${path}`} onClick={onAsk}>Pedir ajuste</button>}
              <button
                className="plain danger"
                disabled={blocked}
                aria-label={`Descartar los cambios de ${path}`}
                onClick={() => setConfirming(token)}
              >
                Descartar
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
            {isNew && <p>Se sumó desde que abriste la revisión.</p>}
            {conflict && <p className="error">Conflicto: {describeProblem(texts.errors, conflict)}</p>}
            {sensitive && <p className="sensitive">Otras herramientas lo ejecutan u obedecen: revisalo bien.</p>}
            {committed !== null && (
              <details>
                <summary className="sensitive">
                  Ya tenía cambios tuyos sin commitear: un commit se los lleva también. Ver todo lo que entraría
                </summary>
                <Diff before={committed} after={after} />
              </details>
            )}
          </div>
          {before === '' && after === '' ? <p className="review-detail">Archivo vacío.</p> : <NumberedDiff lines={lines} />}
        </>
      )}
    </section>
  );
}
