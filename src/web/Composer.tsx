import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ADAPTERS } from '../shared/adapters.ts';
import { mentionedIds, newMentions, recipientsOf } from '../shared/recipients.ts';
import type { Room } from '../shared/types.ts';
import { postMessage } from './api.ts';

const MAX_MESSAGE_CHARS = 100_000;

const draftKey = (roomId: string) => `borrador:${roomId}`;

function whyNotBlind({ turn, queue, run, participants }: Room): string | null {
  if (turn || queue.length > 0) return 'Disponible cuando terminen los turnos.';
  if (run?.state === 'running') return 'Disponible cuando termine la corrida.';
  const able = participants.filter(({ adapter, muted }) => Object.hasOwn(ADAPTERS, adapter) && !muted);
  return able.length < 2 ? 'Hacen falta dos agentes que lance la app, sin silenciar.' : null;
}

interface ComposerProps {
  room: Room;
  // Solo crece: así no se pierde lo que se pidió durante un envío.
  prepared: string[];
  onSend: () => void;
}

export function Composer({ room, prepared, onSend }: ComposerProps) {
  const roomId = room.id;
  const [draft, setDraft] = useState(() => localStorage.getItem(draftKey(roomId)) ?? '');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const [blind, setBlind] = useState(false);
  const attemptRef = useRef<{ body: string; clientId: string; blind: boolean } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<number | null>(null);
  const usedRef = useRef(0);
  const unavailable = whyNotBlind(room);
  const recipients = recipientsOf(room, draft, blind);
  const mentioned = mentionedIds(room.participants, draft);

  const changeDraft = (value: string) => {
    setDraft(value);
    localStorage.setItem(draftKey(roomId), value);
  };

  const insertText = (text: string, position: number) => {
    const before = draft.slice(0, position);
    const after = draft.slice(position);
    const left = before && !/\s$/.test(before) ? ' ' : '';
    const right = /^\s/.test(after) ? '' : ' ';
    const inserted = before + left + text + right;
    if (inserted.length + after.length > MAX_MESSAGE_CHARS) {
      setProblem('No entra la mención: el mensaje ya tiene el largo máximo.');
      return;
    }
    setProblem('');
    changeDraft(inserted + after);
    caretRef.current = inserted.length;
  };

  const mention = (name: string) => {
    const input = inputRef.current;
    if (newMentions(draft, [`@${name}`]).length === 0) {
      // Ya está mencionado: no se repite, solo se vuelve al texto.
      input?.focus();
      input?.setSelectionRange(draft.length, draft.length);
      return;
    }
    insertText(`@${name}`, input?.selectionStart ?? draft.length);
  };

  useLayoutEffect(() => {
    if (caretRef.current === null) return;
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = null;
  }, [draft]);

  useEffect(() => {
    const pending = prepared.slice(usedRef.current);
    if (sending || pending.length === 0) return;
    usedRef.current = prepared.length;
    const fresh = newMentions(draft, pending);
    if (fresh.length > 0) insertText(fresh.join(' '), draft.length);
  }, [prepared, sending]);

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
          ref={inputRef}
          autoFocus
          rows={1}
          maxLength={MAX_MESSAGE_CHARS}
          placeholder="Escribí a la sala…"
          value={draft}
          readOnly={sending}
          onChange={(event) => changeDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="submit" className="primary" disabled={!draft.trim() || sending}>Enviar</button>
      </div>
      <div className="audience">
        <span className="muted" role="status">
          {recipients.length > 0 ? 'Le llega a' : 'No convoca a nadie. Mencioná a alguien:'}
        </span>
        {room.participants.filter(({ adapter }) => adapter !== 'human').map(({ id, name, muted }) => (
          <button
            key={id}
            type="button"
            className={mentioned.includes(id) ? 'small chosen' : recipients.includes(id) ? 'small reaches' : 'small'}
            disabled={sending}
            aria-pressed={mentioned.includes(id)}
            title={muted ? `${name} está en silencio` : mentioned.includes(id) ? `${name} ya está mencionado` : `Mencionar a ${name}`}
            aria-label={`Mencionar a ${name}${recipients.includes(id) ? ', le llega' : ''}`}
            onClick={() => mention(name)}
          >
            {name}
          </button>
        ))}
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
