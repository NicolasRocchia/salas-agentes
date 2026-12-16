import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ADAPTERS } from '../shared/adapters.ts';
import type { Room } from '../shared/types.ts';
import { postMessage } from './api.ts';

const draftKey = (roomId: string) => `borrador:${roomId}`;

function whyNotBlind({ turn, queue, run, participants }: Room): string | null {
  if (turn || queue.length > 0) return 'Disponible cuando terminen los turnos.';
  if (run?.state === 'running') return 'Disponible cuando termine la corrida.';
  const able = participants.filter(({ adapter, muted }) => Object.hasOwn(ADAPTERS, adapter) && !muted);
  return able.length < 2 ? 'Hacen falta dos agentes que lance la app, sin silenciar.' : null;
}

export function Composer({ room, onSend }: { room: Room; onSend: () => void }) {
  const roomId = room.id;
  const [draft, setDraft] = useState(() => localStorage.getItem(draftKey(roomId)) ?? '');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const [blind, setBlind] = useState(false);
  const attemptRef = useRef<{ body: string; clientId: string; blind: boolean } | null>(null);
  const unavailable = whyNotBlind(room);

  const changeDraft = (value: string) => {
    setDraft(value);
    localStorage.setItem(draftKey(roomId), value);
  };

  const send = async () => {
    if (!draft.trim() || sending) return;
    // Un reintento del mismo texto conserva el clientId: el primer envío pudo haberse guardado.
    if (attemptRef.current?.body !== draft || attemptRef.current.blind !== blind) {
      attemptRef.current = { body: draft, clientId: crypto.randomUUID(), blind };
    }
    setSending(true);
    setProblem('');
    onSend();
    try {
      await postMessage(roomId, attemptRef.current);
      attemptRef.current = null;
      changeDraft('');
      setBlind(false);
    } catch (error) {
      setProblem(error instanceof TypeError ? 'No se pudo enviar. Probá de nuevo.' : (error as Error).message);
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
      <div className="blind-option">
        <label>
          <input
            type="checkbox"
            checked={blind}
            disabled={sending || (unavailable !== null && !blind)}
            aria-describedby="blind-help"
            onChange={(event) => setBlind(event.target.checked)}
          />
          A ciegas
        </label>
        <span id="blind-help" className="muted">
          {unavailable ?? 'Responden sin ver lo que contestan los demás: los que menciones o, si no mencionás a nadie, todos.'}
        </span>
      </div>
      {problem && <p className="error" role="alert">{problem} Tu texto sigue acá.</p>}
    </form>
  );
}
