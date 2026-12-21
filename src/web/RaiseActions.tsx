import { useRef } from 'react';
import { declineRaise, raiseToMetasala } from './api.ts';
import { useAction } from './useAction.ts';

export function RaiseActions({ roomId, seq, name }: { roomId: string; seq: number; name: string }) {
  const { busy, problem, run } = useAction();
  const clientIdRef = useRef(crypto.randomUUID());
  return (
    <>
      <div className="pending-actions">
        <button
          className="secondary"
          aria-label={`Enviar a la mesa la propuesta de ${name}`}
          aria-disabled={busy}
          data-commits
          onClick={() => !busy && run(() => raiseToMetasala(roomId, { request: seq, clientId: clientIdRef.current }))}
        >
          Enviar
        </button>
        <button
          className="plain"
          aria-label={`Descartar la propuesta de ${name}`}
          aria-disabled={busy}
          data-commits
          onClick={() => !busy && run(() => declineRaise(roomId, seq))}
        >
          Descartar
        </button>
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  );
}
