import { useRef } from 'react';
import { declineRaise, raiseToMetasala } from './api.ts';
import { useRaiseDraft, writeRaiseDraft } from './draft.ts';
import { useAction } from './useAction.ts';

const MAX_RAISE_CHARS = 20_000;

export function RaiseActions({ roomId, seq, name, text }: { roomId: string; seq: number; name: string; text: string }) {
  const { busy, problem, run } = useAction();
  // Uno por propuesta y no por botonera: la misma propuesta se ve en la charla y en Te toca, y Enviar manda lo editado desde cualquiera de las dos.
  const draft = useRaiseDraft(roomId, seq);
  const setDraft = (next: string | null) => writeRaiseDraft(roomId, seq, next);
  const startedHereRef = useRef(false);
  // Un reintento del mismo texto repite el client_id; un texto distinto es otro envío.
  const attemptRef = useRef<{ body: string | undefined; clientId: string } | null>(null);
  const body = draft?.trim();

  const send = () => {
    if (busy || body === '') return;
    if (!attemptRef.current || attemptRef.current.body !== body) attemptRef.current = { body, clientId: crypto.randomUUID() };
    const { clientId } = attemptRef.current;
    void run(() => raiseToMetasala(roomId, { request: seq, clientId, ...(body !== undefined && { body }) }));
  };
  const edit = () => {
    if (busy) return;
    startedHereRef.current = true;
    setDraft(text);
  };
  // El campo aparece a la vez en la charla y en Te toca: el foco va solo al del lugar donde se tocó Editar.
  const focusIfStartedHere = (editor: HTMLTextAreaElement | null) => {
    if (!editor || !startedHereRef.current) return;
    startedHereRef.current = false;
    editor.focus();
  };

  return (
    <>
      {draft !== null && (
        <textarea
          ref={focusIfStartedHere}
          className="raise-edit"
          aria-label={`Texto de la propuesta de ${name}`}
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
          <button className="plain" aria-label={`Editar la propuesta de ${name} antes de enviarla`} aria-disabled={busy} onClick={edit}>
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
