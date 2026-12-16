import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { postMessage } from './api.ts';

const draftKey = (roomId: string) => `borrador:${roomId}`;

export function Composer({ roomId, onSend }: { roomId: string; onSend: () => void }) {
  const [draft, setDraft] = useState(() => sessionStorage.getItem(draftKey(roomId)) ?? '');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const attemptRef = useRef<{ body: string; clientId: string } | null>(null);

  const changeDraft = (value: string) => {
    setDraft(value);
    sessionStorage.setItem(draftKey(roomId), value);
  };

  const send = async () => {
    if (!draft.trim() || sending) return;
    // Un reintento del mismo texto conserva el clientId: el primer envío pudo haberse guardado.
    if (attemptRef.current?.body !== draft) {
      attemptRef.current = { body: draft, clientId: crypto.randomUUID() };
    }
    setSending(true);
    setFailed(false);
    onSend();
    try {
      await postMessage(roomId, attemptRef.current);
      attemptRef.current = null;
      changeDraft('');
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send();
  };

  return (
    <form
      className="composer"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void send();
      }}
    >
      <label htmlFor="message">Tu mensaje. Usá @ para darle el turno a un agente. Enter envía, Shift+Enter agrega una línea.</label>
      <div className="row">
        <textarea
          id="message"
          autoFocus
          rows={1}
          maxLength={100_000}
          placeholder="Escribí a la sala…"
          value={draft}
          readOnly={sending}
          onChange={(event) => changeDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="submit" className="primary" disabled={!draft.trim() || sending}>Enviar</button>
      </div>
      {failed && (
        <p className="error" role="alert">
          No se pudo enviar. Tu texto sigue acá: probá de nuevo.
        </p>
      )}
    </form>
  );
}
