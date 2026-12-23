import { useRef, useState, type KeyboardEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { raiseToMetasala } from './api.ts';
import { readMesaDraft, writeMesaDraft } from './draft.ts';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

const MAX_RAISE_CHARS = 20_000;

export function MetasalaBox({ room, onSend }: { room: Room; onSend: () => void }) {
  const since = room.linkedSince ?? 0;
  const [draft, setDraft] = useState(() => readMesaDraft(room.id, since));
  const changeDraft = (text: string) => {
    setDraft(text);
    writeMesaDraft(room.id, since, text);
  };
  const t = useTexts().problems;
  const { busy, problem, run } = useAction();
  const attemptRef = useRef<{ body: string; clientId: string } | null>(null);
  const body = draft.trim();

  const send = () => {
    if (!body || busy) return;
    if (attemptRef.current?.body !== body) attemptRef.current = { body, clientId: crypto.randomUUID() };
    void run(async () => {
      const sent = attemptRef.current!;
      await raiseToMetasala(room.id, sent);
      attemptRef.current = null;
      setDraft('');
      // Con la respuesta demorada, la persona pudo cambiar de pestaña, volver y empezar otro mensaje.
      if (readMesaDraft(room.id, since).trim() === sent.body) writeMesaDraft(room.id, since, '');
      onSend();
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    // El Enter que abrió la pestaña puede seguir apretado cuando el foco llega al campo, que ya trae el borrador.
    if (!event.repeat) send();
  };

  return (
    <>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <label htmlFor="metasala-message" className="sr-only">Tu mensaje para la mesa</label>
        <div className="composer-field">
          <textarea
            id="metasala-message"
            autoFocus
            rows={1}
            maxLength={MAX_RAISE_CHARS}
            placeholder="Escribí a la mesa…"
            value={draft}
            readOnly={busy}
            onChange={(event) => changeDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
        </div>
        <div className="composer-options">
          <p className="muted">Lo leen las otras salas. Sale con el nombre de tu sala y no les da la palabra a tus agentes.</p>
          <div className="composer-actions">
            <button type="submit" className="primary" disabled={!body || busy} title="Enter envía. Shift+Enter agrega una línea.">
              Enviar a la mesa
            </button>
          </div>
        </div>
        {problem && <p className="error" role="alert">{t.textKept({ problem })}</p>}
      </form>
    </>
  );
}
