import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
import { ADAPTERS } from '../shared/adapters.ts';
import { mentionedIds, newMentions, recipientsOf } from '../shared/recipients.ts';
import type { Room } from '../shared/types.ts';
import { postMessage, uploadImage } from './api.ts';
import { describeChip } from './audience.ts';
import { describeQuiet } from './presence.ts';
import { useNow } from './useNow.ts';

const MAX_MESSAGE_CHARS = 100_000;
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/gif';

interface PendingImage {
  key: string;
  preview: string;
  id: string | null;
}

const draftKey = (roomId: string) => `borrador:${roomId}`;

function whyNotBlind({ turn, queue, status, run, participants }: Room): string | null {
  if (turn || (queue.length > 0 && status !== 'limit')) return 'disponible cuando terminen los turnos';
  if (run?.state === 'running') return 'disponible cuando termine la corrida';
  const launched = participants.filter(({ adapter }) => Object.hasOwn(ADAPTERS, adapter));
  if (launched.length < 2) return 'necesita 2 agentes de la app';
  return launched.filter(({ muted }) => !muted).length < 2 ? 'necesita 2 agentes de la app sin silenciar' : null;
}

interface ComposerProps {
  room: Room;
  // Solo crece: así no se pierde lo que se pidió durante un envío.
  prepared: string[];
  greeting: string | null;
  onGreetingUsed: () => void;
  onSend: () => void;
}

export function Composer({ room, prepared, greeting, onGreetingUsed, onSend }: ComposerProps) {
  const roomId = room.id;
  const [draft, setDraft] = useState(() => localStorage.getItem(draftKey(roomId)) ?? greeting ?? '');
  useEffect(() => {
    if (!greeting) return;
    if (localStorage.getItem(draftKey(roomId)) === null) localStorage.setItem(draftKey(roomId), greeting);
    onGreetingUsed();
  }, []);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [blind, setBlind] = useState(false);
  const [images, setImages] = useState<PendingImage[]>([]);
  const attemptRef = useRef<{ body: string; clientId: string; blind: boolean; attachments: string[] } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const uploadsRef = useRef(new AbortController());
  // Al cambiar de sala las imágenes del borrador se descartan. Lo que el servidor ya guardó se borra solo, por no enviarse.
  useEffect(() => {
    const uploads = new AbortController();
    uploadsRef.current = uploads;
    return () => {
      uploads.abort();
      for (const { preview } of imagesRef.current) URL.revokeObjectURL(preview);
    };
  }, []);
  const uploading = images.some(({ id }) => id === null);
  const canSend = (draft.trim() !== '' || images.length > 0) && !uploading && !sending;

  const addImages = (files: File[]): boolean => {
    const chosen = files.filter(({ type }) => type.startsWith('image/'));
    if (chosen.length === 0) return false;
    const free = MAX_IMAGES - images.length;
    setProblem(chosen.length > free ? `Hasta ${MAX_IMAGES} imágenes por mensaje.` : '');
    for (const file of chosen.slice(0, Math.max(0, free))) {
      if (file.size > MAX_IMAGE_BYTES) {
        setProblem('Una imagen pasa de 5 MB.');
        continue;
      }
      const key = crypto.randomUUID();
      const preview = URL.createObjectURL(file);
      setImages((current) => [...current, { key, preview, id: null }]);
      const { signal } = uploadsRef.current;
      uploadImage(roomId, file, signal)
        .then(({ id }) => setImages((current) => current.map((image) => (image.key === key ? { ...image, id } : image))))
        .catch((error: unknown) => {
          URL.revokeObjectURL(preview);
          if (signal.aborted) return;
          setImages((current) => current.filter((image) => image.key !== key));
          setProblem(error instanceof TypeError ? 'No se pudo subir la imagen.' : (error as Error).message);
        });
    }
    return true;
  };

  const removeImage = (key: string) => {
    setImages((current) => {
      const removed = current.find((image) => image.key === key);
      if (removed) URL.revokeObjectURL(removed.preview);
      return current.filter((image) => image.key !== key);
    });
  };

  const onDrop = (event: DragEvent) => {
    if (sending || !addImages([...event.dataTransfer.files])) return;
    event.preventDefault();
  };
  const caretRef = useRef<number | null>(null);
  const usedRef = useRef(0);
  const unavailable = whyNotBlind(room);
  const recipients = recipientsOf(room, draft, blind);
  const mentioned = mentionedIds(room.participants, draft);
  const agents = room.participants.filter(({ adapter }) => adapter !== 'human');
  const now = useNow();
  const quiet = draft.trim() === '' && images.length === 0 ? null : describeQuiet(room.participants, recipients, mentioned, now);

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
      inputRef.current?.focus();
      return;
    }
    setProblem('');
    changeDraft(inserted + after);
    caretRef.current = inserted.length;
  };

  const focusAt = (position: number) => {
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(position, position);
  };

  const mention = (name: string) => {
    if (newMentions(draft, [`@${name}`]).length === 0) focusAt(draft.length);
    else insertText(`@${name}`, inputRef.current?.selectionStart ?? draft.length);
  };

  useLayoutEffect(() => {
    if (caretRef.current === null) return;
    focusAt(caretRef.current);
    caretRef.current = null;
  }, [draft]);

  useEffect(() => {
    const pending = prepared.slice(usedRef.current);
    if (sending || pending.length === 0) return;
    usedRef.current = prepared.length;
    const fresh = newMentions(draft, pending);
    if (fresh.length > 0) insertText(fresh.join(' '), draft.length);
    else focusAt(draft.length);
  }, [prepared, sending]);

  const send = async () => {
    if (!canSend) return;
    const attachments = images.map(({ id }) => id!);
    // Un reintento del mismo mensaje conserva el clientId: el primer envío pudo haberse guardado.
    const previous = attemptRef.current;
    if (previous?.body !== draft || previous.blind !== blind || String(previous.attachments) !== String(attachments)) {
      attemptRef.current = { body: draft, clientId: crypto.randomUUID(), blind, attachments };
    }
    setSending(true);
    setProblem('');
    onSend();
    try {
      await postMessage(roomId, attemptRef.current!);
      attemptRef.current = null;
      changeDraft('');
      setBlind(false);
      for (const { preview } of images) URL.revokeObjectURL(preview);
      setImages([]);
    } catch (error) {
      setProblem(error instanceof TypeError ? 'No se pudo enviar. Probá de nuevo.' : (error as Error).message);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    // El Enter que activó un botón puede seguir apretado cuando el foco llega al campo.
    if (!event.repeat) void send();
  };

  return (
    <form
      className="composer"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void send();
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={onDrop}
    >
      <label htmlFor="message" className="sr-only">Tu mensaje</label>
      {images.length > 0 && (
        <ul className="composer-images" aria-label="Imágenes para enviar">
          {images.map(({ key, preview, id }) => (
            <li key={key} className={id === null ? 'uploading' : undefined}>
              <img src={preview} alt={id === null ? 'Subiendo imagen' : 'Imagen para enviar'} />
              <button type="button" className="small" disabled={sending} aria-label="Quitar imagen" onClick={() => removeImage(key)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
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
          onPaste={(event) => {
            if (!sending && addImages([...event.clipboardData.files])) event.preventDefault();
          }}
        />
        <input
          ref={fileRef}
          type="file"
          accept={IMAGE_TYPES}
          multiple
          hidden
          onChange={(event) => {
            addImages([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          className="secondary"
          disabled={sending || images.length >= MAX_IMAGES}
          title={`Adjuntar imágenes PNG, JPEG, WEBP o GIF, hasta ${MAX_IMAGES} de 5 MB`}
          onClick={() => fileRef.current?.click()}
        >
          Imagen
        </button>
        <button type="submit" className="primary" disabled={!canSend} title={uploading ? 'Esperá a que terminen de subir las imágenes' : undefined}>
          Enviar
        </button>
      </div>
      <div className="composer-options">
      <div className="audience">
        {agents.length > 0 && (
          <span className="muted" role="status">
            {recipients.length > 0 ? 'Le das la palabra a' : 'No le das la palabra a nadie. Tocá un nombre:'}
          </span>
        )}
        {agents.map((agent) => {
          const { id, name } = agent;
          const isMentioned = mentioned.includes(id);
          const isCalled = recipients.includes(id);
          return (
            <button
              key={id}
              type="button"
              className={isMentioned ? 'small chosen' : isCalled ? 'small reaches' : 'small'}
              disabled={sending}
              aria-pressed={isMentioned}
              title={describeChip({ room, agent, mentioned: isMentioned, blind, anyMentioned: agents.some((other) => mentioned.includes(other.id)) })}
              aria-label={`Mencionar a ${name}${isCalled ? ', le das la palabra' : ''}`}
              onClick={() => mention(name)}
            >
              {isCalled && <span aria-hidden="true">✓ </span>}
              {name}
            </button>
          );
        })}
      </div>
      <div className="blind-option">
        <label>
          <input
            type="checkbox"
            checked={blind}
            disabled={sending || (unavailable !== null && !blind)}
            aria-describedby="blind-why blind-help"
            onChange={(event) => setBlind(event.target.checked)}
          />
          A ciegas
        </label>
        {unavailable && <span id="blind-why" className="muted blind-why">{unavailable}</span>}
        <button
          type="button"
          className="small help-toggle"
          aria-expanded={helpOpen}
          aria-controls="composer-help"
          aria-label="Ayuda para escribir"
          title="Ayuda para escribir"
          onClick={() => setHelpOpen(!helpOpen)}
        >
          <span className="help-long">Ayuda</span>
          <span className="help-short">?</span>
        </button>
      </div>
      </div>
      <div id="composer-help" className={helpOpen ? 'composer-help muted' : 'sr-only'}>
        <p>Usá @ para darle el turno a un agente. Enter envía, Shift+Enter agrega una línea. Podés pegar o arrastrar imágenes.</p>
        <p id="blind-help">
          A ciegas: responden sin ver lo que contestan los demás, los que menciones o, si no mencionás a nadie, todos.
        </p>
        <p>Pausar deja terminar el turno y frena lo que sigue. Detener corta el turno ahora y descarta los turnos que esperaban.</p>
      </div>
      {quiet && <p className="muted quiet-agents" role="status">{quiet}</p>}
      {problem && <p className="error" role="alert">{problem} Tu texto sigue acá.</p>}
    </form>
  );
}
