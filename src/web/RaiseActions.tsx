import { useRef, useState } from 'react';
import { declineRaise, raiseToMetasala } from './api.ts';
import { useAction } from './useAction.ts';

const MAX_RAISE_CHARS = 20_000;

export function RaiseActions({ roomId, seq, name, text }: { roomId: string; seq: number; name: string; text: string }) {
  const { busy, problem, run } = useAction();
  const [draft, setDraft] = useState<string | null>(null);
  // Un reintento del mismo texto repite el client_id; un texto distinto es otro envío.
  const attemptRef = useRef<{ body: string | undefined; clientId: string } | null>(null);
  const body = draft?.trim();

  const send = () => {
    if (busy || body === '') return;
    if (!attemptRef.current || attemptRef.current.body !== body) attemptRef.current = { body, clientId: crypto.randomUUID() };
    const { clientId } = attemptRef.current;
    void run(() => raiseToMetasala(roomId, { request: seq, clientId, ...(body !== undefined && { body }) }));
  };

  return (
    <>
      {draft !== null && (
        <textarea
          className="raise-edit"
          aria-label={`Texto de la propuesta de ${name}`}
          autoFocus
          rows={4}
          maxLength={MAX_RAISE_CHARS}
          value={draft}
          readOnly={busy}
          onChange={(event) => setDraft(event.target.value)}
        />
      )}
      <div className="pending-actions">
        <button
          className="secondary"
          aria-label={draft === null ? `Enviar a la mesa la propuesta de ${name}` : `Enviar a la mesa la propuesta de ${name}, con tus cambios`}
          aria-disabled={busy || body === ''}
          data-commits
          onClick={send}
        >
          Enviar
        </button>
        {draft === null ? (
          <button className="plain" aria-label={`Editar la propuesta de ${name} antes de enviarla`} aria-disabled={busy} onClick={() => !busy && setDraft(text)}>
            Editar
          </button>
        ) : (
          <button className="plain" aria-label={`Dejar la propuesta de ${name} como estaba`} aria-disabled={busy} onClick={() => !busy && setDraft(null)}>
            Cancelar
          </button>
        )}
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
