import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { closeAsks } from './api.ts';
import { isSecondClick } from './clicks.ts';
import { describeMoment } from './days.ts';
import { RunRequest } from './RunRequest.tsx';
import { useAction } from './useAction.ts';
import { useToday } from './useNow.ts';
import { useSettling } from './useSettledClicks.ts';
import { RaiseActions } from './RaiseActions.tsx';
import { describeFiles, pendingKeys, yourTurnOf } from './yourTurn.ts';

const NOTICE_GAP = 8;

interface PendingTabProps {
  room: Room;
  reviewing: boolean;
  onAnswer: (name: string) => void;
  onShowMessage: (seq: number) => void;
  onReview: (fromRun: string | null) => void;
}

function sectionWithFocus(list: HTMLElement | null): number | null {
  const focused = document.activeElement;
  if (!list?.contains(focused)) return null;
  return Math.max(0, [...list.querySelectorAll('section')].findIndex((section) => section.contains(focused)));
}

export function PendingTab({ room, reviewing, onAnswer, onShowMessage, onReview }: PendingTabProps) {
  const { busy, problem, run: act } = useAction();
  const today = useToday();
  const listRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const pending = yourTurnOf(room);
  const { run, asks, raises, files } = pending;
  const shown = pendingKeys(pending).join();
  // La revisión tapa la lista: lo que cambió mientras tanto recién se ve al volver.
  const isSettled = useSettling(listRef, `${reviewing}`);
  const [ignored, setIgnored] = useState<Element | null>(null);
  if (ignored && shown === '') setIgnored(null);
  const guardCommits = (event: MouseEvent) => {
    const button = (event.target as Element).closest('[data-commits]');
    const taken = isSettled() || !button;
    if (!taken) event.stopPropagation();
    if (taken || !isSecondClick(event)) setIgnored(taken ? null : button);
  };
  useLayoutEffect(() => {
    if (!ignored) return;
    const notice = noticeRef.current!;
    const coveredBy = ignored.getBoundingClientRect().bottom + NOTICE_GAP - notice.getBoundingClientRect().top;
    if (coveredBy > 0) notice.parentElement!.scrollTop += coveredBy;
  }, [ignored]);
  // Se mira antes de que React quite la sección: después, el foco ya se perdió.
  const focusedAt = sectionWithFocus(listRef.current);

  useLayoutEffect(() => {
    const list = listRef.current!;
    if (focusedAt === null || list.contains(document.activeElement)) return;
    const sections = list.querySelectorAll('section');
    if (sections.length > 0) sections[Math.min(focusedAt, sections.length - 1)]!.focus();
    else {
      document.getElementById('tab-pending')?.focus();
      // Con el panel encima de la charla el campo no recibe foco, y queda en la pestaña.
      document.querySelector<HTMLElement>('.composer textarea')?.focus();
    }
  }, [shown]);

  const done = (seqs: number[]) => {
    if (!busy) void act(() => closeAsks(room.id, seqs));
  };

  return (
    <>
      <div className="pending" ref={listRef} onClickCapture={guardCommits}>
        {run && <RunRequest key={run.id} room={room} run={run} onReview={() => onReview(run.id)} />}
        {asks.map(({ seq, name, text, at }) => (
          <section key={seq} aria-label={`Pedido de ${name}`} tabIndex={-1}>
            <p>
              <strong>{name} te pide:</strong> <bdi>{text}</bdi>{' '}
              <time className="muted" dateTime={at}>{describeMoment(Date.parse(at), today)}</time>
            </p>
            <div className="pending-actions">
              <button className="secondary" aria-label={`Responder a ${name}`} onClick={() => onAnswer(name)}>Responder</button>
              <button className="plain" aria-label={`Ver el mensaje de ${name}`} onClick={() => onShowMessage(seq)}>Ver</button>
              <button className="plain" aria-label={`Listo, el pedido de ${name}`} aria-disabled={busy} data-commits onClick={() => done([seq])}>Listo</button>
            </div>
          </section>
        ))}
        {raises.map(({ seq, name, text, at }) => (
          <section key={`mesa-${seq}`} aria-label={`Propuesta de ${name} para la mesa`} tabIndex={-1}>
            <p>
              <strong>{name} propone mandar a la mesa:</strong>{' '}
              <time className="muted" dateTime={at}>{describeMoment(Date.parse(at), today)}</time>
            </p>
            <blockquote className="raise-text"><bdi>{text}</bdi></blockquote>
            <RaiseActions roomId={room.id} seq={seq} name={name} text={text} />
          </section>
        ))}
        {asks.length > 1 && (
          <div className="pending-all">
            <button className="plain" aria-disabled={busy} data-commits onClick={() => done(asks.map(({ seq }) => seq))}>Listo todo</button>
          </div>
        )}
        {files > 0 && (
          <section className="pending-files" aria-label="Archivos para aplicar" tabIndex={-1}>
            <span>{describeFiles(files)}</span>
            <button className="secondary" onClick={() => onReview(null)}>Revisar</button>
          </section>
        )}
        {problem && <p className="error" role="alert">{problem}</p>}
        {shown === '' && (
          <p className="muted">
            Nada por ahora. Acá aparecen los comandos para aprobar, los pedidos y las propuestas de los agentes, y los archivos para aplicar.
          </p>
        )}
      </div>
      {/* Afuera de la lista: adentro correría los botones y contaría como otro cambio. */}
      <p className="pending-ignored" role="status" ref={noticeRef}>
        {ignored && 'No se tomó el clic: la lista recién se abrió o cambió. Fijate y volvé a tocar.'}
      </p>
    </>
  );
}
