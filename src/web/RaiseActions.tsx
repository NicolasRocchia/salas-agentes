import { useRef } from 'react';
import { declineRaise, raiseToMetasala } from './api.ts';
import { useRaiseDraft, writeRaiseDraft } from './draft.ts';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

const MAX_RAISE_CHARS = 20_000;

interface RaiseActionsProps {
  roomId: string;
  seq: number;
  name: string;
  text: string;
  onSolved?: (how: 'raised' | 'declined') => void;
}

export function RaiseActions({ roomId, seq, name, text, onSolved }: RaiseActionsProps) {
  const { raiseActions: t, actions } = useTexts();
  const { busy, problem, run } = useAction();
  // Uno por propuesta y no por botonera: la misma propuesta se ve en la mesa y en Te toca, y Enviar manda lo editado desde cualquiera de las dos.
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
    void run(async () => {
      await raiseToMetasala(roomId, { request: seq, clientId, ...(body !== undefined && { body }) });
      onSolved?.('raised');
    });
  };
  const decline = () => {
    if (busy) return;
    void run(async () => {
      await declineRaise(roomId, seq);
      onSolved?.('declined');
    });
  };
  const edit = () => {
    if (busy) return;
    startedHereRef.current = true;
    setDraft(text);
  };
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
          aria-label={t.text({ name })}
          rows={4}
          maxLength={MAX_RAISE_CHARS}
          value={draft}
          readOnly={busy}
          onChange={(event) => setDraft(event.target.value)}
        />
      )}
      <div className="turn-actions">
        <button
          className="secondary"
          aria-label={draft === null ? t.sendLabel({ name }) : t.sendEditedLabel({ name })}
          aria-disabled={busy || body === ''}
          data-commits
          onClick={send}
        >
          {t.send}
        </button>
        {draft === null ? (
          <button className="plain" aria-label={t.editLabel({ name })} aria-disabled={busy} onClick={edit}>
            {t.edit}
          </button>
        ) : (
          <button className="plain" aria-label={t.cancelLabel({ name })} aria-disabled={busy} onClick={() => !busy && setDraft(null)}>
            {actions.cancel}
          </button>
        )}
        <button
          className="plain"
          aria-label={t.discardLabel({ name })}
          aria-disabled={busy}
          data-commits
          onClick={decline}
        >
          {t.discard}
        </button>
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  );
}
