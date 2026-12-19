import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { closeAsks } from './api.ts';
import { useAction } from './useAction.ts';
import { announce, describeFiles, summarize, yourTurnOf } from './yourTurn.ts';

const timeFormat = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit' });

interface YourTurnBarProps {
  room: Room;
  onShowChanges: () => void;
  onShowMessage: (seq: number) => void;
}

function lineWithFocus(bar: HTMLElement | null): number | null {
  const focused = document.activeElement;
  if (!bar?.contains(focused)) return null;
  return Math.max(0, [...bar.querySelectorAll('li')].findIndex((line) => line.contains(focused)));
}

// Al cerrarse un pedido se corren los demás: el segundo clic de un doble clic caería sobre otro botón.
function ignoreDoubleClick(event: MouseEvent) {
  if (event.detail > 1) event.stopPropagation();
}

export function YourTurnBar({ room, onShowChanges, onShowMessage }: YourTurnBarProps) {
  const [open, setOpen] = useState(false);
  const { busy, problem, run } = useAction();
  const barRef = useRef<HTMLElement>(null);
  const pending = yourTurnOf(room);
  const { files, asks } = pending;
  const empty = files === 0 && asks.length === 0;
  const shown = [files > 0, ...asks.map(({ seq }) => seq)].join();
  // Se mira antes de que React quite la línea: después, el foco ya se perdió.
  const focusedLine = lineWithFocus(barRef.current);

  useEffect(() => {
    if (empty) setOpen(false);
  }, [empty]);

  useLayoutEffect(() => {
    if (focusedLine === null || barRef.current?.contains(document.activeElement)) return;
    const lines = barRef.current?.querySelectorAll('li') ?? [];
    const next = lines[Math.min(focusedLine, lines.length - 1)]?.querySelector<HTMLElement>('button');
    (next ?? document.querySelector<HTMLElement>('.composer textarea'))?.focus();
  }, [shown]);

  const done = (seqs: number[]) => {
    if (!busy) void run(() => closeAsks(room.id, seqs));
  };

  return (
    <>
      <div className="sr-only" role="status">{announce(pending)}</div>
      {!empty && (
        <section className="your-turn" aria-label="Te toca a vos" ref={barRef} onClickCapture={ignoreDoubleClick}>
          <button type="button" className="your-turn-summary" aria-expanded={open} aria-controls="your-turn-list" onClick={() => setOpen(!open)}>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span>
            <strong>Te toca a vos</strong>
            <bdi className="your-turn-text">{summarize(pending)}</bdi>
          </button>
          {open && (
            <ul id="your-turn-list">
              {files > 0 && (
                <li>
                  <span>{describeFiles(files)}</span>
                  <button type="button" className="small" onClick={onShowChanges}>Revisar</button>
                </li>
              )}
              {asks.map(({ seq, name, text, at }) => (
                <li key={seq}>
                  <span>
                    <strong>{name} te pide:</strong> <bdi>{text}</bdi>{' '}
                    <time className="muted" dateTime={at}>{timeFormat.format(new Date(at))}</time>
                  </span>
                  <button type="button" className="small" onClick={() => onShowMessage(seq)} aria-label={`Ver el mensaje de ${name}`}>Ver</button>
                  <button type="button" className="small" aria-disabled={busy} onClick={() => done([seq])} aria-label={`Listo, el pedido de ${name}`}>
                    Listo
                  </button>
                </li>
              ))}
              {asks.length > 1 && (
                <li className="your-turn-all">
                  <button type="button" className="small" aria-disabled={busy} onClick={() => done(asks.map(({ seq }) => seq))}>
                    Listo todo
                  </button>
                </li>
              )}
            </ul>
          )}
          {problem && <p className="error" role="alert">{problem}</p>}
        </section>
      )}
    </>
  );
}
