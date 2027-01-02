import type { KeyboardEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { raiseToMetasala } from './api.ts';
import { readMesaDraft, useMesaDraft, writeMesaDraft } from './draft.ts';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

const MAX_RAISE_CHARS = 20_000;
// Fuera del componente: cambiar de pestaña lo desmonta aunque un envío siga sin respuesta, y repetirlo con otro clientId lo mandaría dos veces.
const attempts = new Map<string, { body: string; clientId: string }>();

export function MetasalaBox({ room, onSend }: { room: Room; onSend: () => void }) {
  const since = room.linkedSince ?? 0;
  const draft = useMesaDraft(room.id, since);
  const { metasalaBox: t, composer, problems } = useTexts();
  const { busy, problem, run } = useAction();
  const body = draft.trim();
  const attempt = `${room.id} ${since}`;

  const change = (text: string) => {
    if (!text.trim()) attempts.delete(attempt);
    writeMesaDraft(room.id, since, text);
  };
  const send = () => {
    if (!body || busy) return;
    if (attempts.get(attempt)?.body !== body) attempts.set(attempt, { body, clientId: crypto.randomUUID() });
    const sent = attempts.get(attempt)!;
    void run(async () => {
      await raiseToMetasala(room.id, sent);
      // Con la respuesta demorada, la persona pudo cambiar de pestaña, volver y empezar otro mensaje.
      if (attempts.get(attempt) === sent) {
        attempts.delete(attempt);
        if (readMesaDraft(room.id, since).trim() === sent.body) writeMesaDraft(room.id, since, '');
      }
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
        <label htmlFor="metasala-message" className="sr-only">{t.label}</label>
        <div className="composer-card">
          <div className="composer-field">
            <textarea
              id="metasala-message"
              autoFocus
              rows={1}
              maxLength={MAX_RAISE_CHARS}
              placeholder={t.placeholder}
              value={draft}
              readOnly={busy}
              onChange={(event) => change(event.target.value)}
              onKeyDown={onKeyDown}
            />
          </div>
          <div className="composer-options">
            <p className="muted">{t.help}</p>
            <div className="composer-actions">
              <button type="submit" className="primary" disabled={!body || busy} title={composer.sendTitle}>
                {t.send}
              </button>
            </div>
          </div>
        </div>
        {problem && <p className="error" role="alert">{problems.textKept({ problem })}</p>}
      </form>
    </>
  );
}
