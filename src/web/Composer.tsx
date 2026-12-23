import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
import { ADAPTERS } from '../shared/adapters.ts';
import { displayFormats } from '../shared/formats.ts';
import { mentionedIds, newMentions, recipientsOf } from '../shared/recipients.ts';
import { MAX_MESSAGE_CHARS, type Participant, type Room } from '../shared/types.ts';
import { chipOf } from './agentState.ts';
import { postMessage, uploadImage } from './api.ts';
import { describeChip, describeRecipients } from './audience.ts';
import { complete, completionAt } from './completion.ts';
import { Completions } from './Completions.tsx';
import { Dot } from './Glyph.tsx';
import { messageKey } from './draft.ts';
import { prepare, type Prepared } from './prepared.ts';
import { describeQuiet } from './presence.ts';
import { useNow } from './useNow.ts';
import { useProblem } from './useProblem.ts';
import { useTexts } from './useTexts.ts';

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/gif';
const BLIND_HELP = 'Responden sin ver lo que contestan los demás: los que menciones o, si no mencionás a nadie, todos.';

interface PendingImage {
  key: string;
  preview: string;
  id: string | null;
}

const COMPLETIONS_ID = 'completions';


function whyNotBlind({ turn, queue, status, run, participants }: Room): string | null {
  if (turn || (queue.length > 0 && status !== 'limit')) return queue.length > 0 ? 'hay turnos sin terminar' : 'hay un turno en curso';
  if (run?.state === 'running') return 'hay una corrida en curso';
  const launched = participants.filter(({ adapter }) => Object.hasOwn(ADAPTERS, adapter));
  if (launched.length < 2) return 'hacen falta 2 agentes de la app';
  return launched.filter(({ muted }) => !muted).length < 2 ? 'hacen falta 2 agentes de la app sin silenciar' : null;
}

interface ComposerProps {
  room: Room;
  compact: boolean;
  // Lo que todavía no entró al campo: durante un envío espera, para no perderse.
  prepared: Prepared[];
  onPreparedUsed: (used: Prepared[]) => void;
  greeting: string | null;
  onGreetingUsed: () => void;
  onSend: () => void;
}

export function Composer({ room, compact, prepared, onPreparedUsed, greeting, onGreetingUsed, onSend }: ComposerProps) {
  const roomId = room.id;
  const [draft, setDraft] = useState(() => localStorage.getItem(messageKey(roomId)) ?? greeting ?? '');
  useEffect(() => {
    if (!greeting) return;
    if (localStorage.getItem(messageKey(roomId)) === null) localStorage.setItem(messageKey(roomId), greeting);
    onGreetingUsed();
  }, []);
  const [sending, setSending] = useState(false);
  const t = useTexts().problems;
  const [problem, setProblem] = useProblem();
  const [blind, setBlind] = useState(false);
  const [images, setImages] = useState<PendingImage[]>([]);
  const attemptRef = useRef<{ body: string; clientId: string; blind: boolean; attachments: string[] } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const uploadsRef = useRef(new Map<string, AbortController>());
  // Al cambiar de sala las imágenes del borrador se descartan. Lo que el servidor ya guardó se borra solo, por no enviarse.
  useEffect(
    () => () => {
      for (const upload of uploadsRef.current.values()) upload.abort();
      for (const { preview } of imagesRef.current) URL.revokeObjectURL(preview);
    },
    [],
  );
  const uploading = images.some(({ id }) => id === null);
  const canSend = (draft.trim() !== '' || images.length > 0) && !uploading && !sending;

  const addImages = (files: File[]): boolean => {
    const chosen = files.filter(({ type }) => type.startsWith('image/'));
    if (chosen.length === 0) return false;
    const free = MAX_IMAGES - images.length;
    setProblem(chosen.length > free ? { say: ({ errors }) => errors.too_many_images({ count: MAX_IMAGES }) } : '');
    for (const file of chosen.slice(0, Math.max(0, free))) {
      if (file.size > MAX_IMAGE_BYTES) {
        setProblem({ say: ({ composer }) => composer.oneImageTooLarge });
        continue;
      }
      const key = crypto.randomUUID();
      const preview = URL.createObjectURL(file);
      setImages((current) => [...current, { key, preview, id: null }]);
      const upload = new AbortController();
      uploadsRef.current.set(key, upload);
      uploadImage(roomId, file, upload.signal)
        .then(({ id }) => setImages((current) => current.map((image) => (image.key === key ? { ...image, id } : image))))
        .catch((error: unknown) => {
          URL.revokeObjectURL(preview);
          if (upload.signal.aborted) return;
          setImages((current) => current.filter((image) => image.key !== key));
          setProblem(error instanceof TypeError ? { say: ({ composer }) => composer.uploadFailed } : { error });
        })
        .finally(() => uploadsRef.current.delete(key));
    }
    return true;
  };

  const removeImage = (key: string) => {
    // Si todavía sube, se corta: su falla avisaría de una imagen que ya no está.
    uploadsRef.current.get(key)?.abort();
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
  const unavailable = whyNotBlind(room);
  const recipients = recipientsOf(room, draft, blind);
  const mentioned = mentionedIds(room.participants, draft);
  const agents = room.participants.filter(({ adapter, convenes }) => adapter !== 'human' && !convenes);
  const called = agents.filter(({ id }) => recipients.includes(id)).map(({ name }) => name);
  const inWords = compact && called.length > 0;
  // null si el foco no está en el campo o hay texto elegido.
  const [caret, setCaret] = useState<number | null>(null);
  const [choice, setChoice] = useState(0);
  const [dismissed, setDismissed] = useState(-1);
  // Sin agents a propósito: si uno entra o sale con la lista abierta, moverla haría que Enter elija a otro, y cerrarla, que mande el mensaje.
  const found = useMemo(() => (caret === null ? null : completionAt(draft, caret, agents)), [draft, caret]);
  const completion = sending || found?.start === dismissed ? null : found;
  const chosen = completion ? Math.min(choice, completion.options.length - 1) : 0;
  const now = useNow();
  // Debajo de las opciones, en su propio renglón: así el campo no salta al empezar y al terminar cada turno.
  const blindNote = blind ? 'A ciegas: responden sin ver lo que contestan los demás.' : unavailable && `A ciegas no está disponible: ${unavailable}.`;
  const quiet = draft.trim() === '' && images.length === 0 ? null : describeQuiet(room.participants, recipients, mentioned, now);

  const moveCaret = (position: number | null) => {
    if (position === caret) return;
    setCaret(position);
    setChoice(0);
  };

  const changeDraft = (value: string) => {
    setDraft(value);
    localStorage.setItem(messageKey(roomId), value);
  };

  const write = (next: string, caret: number) => {
    if (next === draft) {
      focusAt(caret);
      return;
    }
    if (next.length > MAX_MESSAGE_CHARS) {
      setProblem({ say: ({ composer }) => composer.messageFull });
      inputRef.current?.focus();
      return;
    }
    setProblem('');
    changeDraft(next);
    caretRef.current = caret;
  };

  const insertText = (text: string, position: number) => {
    const before = draft.slice(0, position);
    const after = draft.slice(position);
    const left = before && !/\s$/.test(before) ? ' ' : '';
    const right = /^\s/.test(after) ? '' : ' ';
    const inserted = before + left + text + right;
    write(inserted + after, inserted.length);
  };

  const focusAt = (position: number) => {
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(position, position);
    moveCaret(position);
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
    if (sending || prepared.length === 0) return;
    onPreparedUsed(prepared);
    const next = prepared.reduce(prepare, draft);
    write(next, next.length);
  }, [prepared, sending]);

  const pick = ({ name }: Participant) => {
    const next = complete(draft, completion!, name);
    setDismissed(completion!.start);
    write(next.text, next.caret);
  };

  const onCompletionKey = (event: KeyboardEvent): boolean => {
    const modified = event.ctrlKey || event.altKey || event.metaKey;
    if (!completion || event.nativeEvent.isComposing || event.shiftKey || (modified && event.key !== 'Enter')) return false;
    const { start, options } = completion;
    const step = { ArrowDown: 1, ArrowUp: options.length - 1 }[event.key];
    if (step !== undefined) setChoice((chosen + step) % options.length);
    else if (event.key === 'Escape') setDismissed(start);
    else if (event.key === 'Enter' || event.key === 'Tab') {
      if (!event.repeat) pick(options[chosen]!);
    } else return false;
    event.preventDefault();
    return true;
  };

  const send = async () => {
    if (!canSend) return;
    const attachments = images.map(({ id }) => id!);
    // Un reintento del mismo mensaje conserva el clientId: el primer envío pudo haberse guardado.
    const previous = attemptRef.current;
    if (previous?.body !== draft || previous.blind !== blind || String(previous.attachments) !== String(attachments)) {
      attemptRef.current = { body: draft, clientId: crypto.randomUUID(), blind, attachments };
    }
    const sent = attemptRef.current!;
    setSending(true);
    setProblem('');
    onSend();
    try {
      await postMessage(roomId, sent);
      attemptRef.current = null;
      setDraft('');
      // Con la respuesta demorada, la persona pudo cambiar de sala, volver y empezar otro mensaje.
      if (localStorage.getItem(messageKey(roomId)) === sent.body) localStorage.setItem(messageKey(roomId), '');
      setBlind(false);
      for (const { preview } of images) URL.revokeObjectURL(preview);
      setImages([]);
    } catch (error) {
      setProblem(error instanceof TypeError ? { say: ({ composer }) => composer.sendFailed } : { error });
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (onCompletionKey(event)) return;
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
      <div className="composer-field">
        {completion && <Completions id={COMPLETIONS_ID} options={completion.options} chosen={chosen} onChoose={setChoice} onPick={pick} />}
        <textarea
          id="message"
          ref={inputRef}
          autoFocus={agents.length > 0}
          rows={1}
          maxLength={MAX_MESSAGE_CHARS}
          placeholder="Escribí a la sala…"
          value={draft}
          readOnly={sending}
          aria-autocomplete="list"
          aria-controls={completion ? COMPLETIONS_ID : undefined}
          aria-activedescendant={completion ? `${COMPLETIONS_ID}-${chosen}` : undefined}
          onChange={(event) => {
            const { value, selectionStart } = event.target;
            changeDraft(value);
            moveCaret(selectionStart);
            if (value.length < draft.length || value[selectionStart - 1] === '@') setDismissed(-1);
          }}
          onSelect={({ currentTarget: { selectionStart, selectionEnd } }) => moveCaret(selectionStart === selectionEnd ? selectionStart : null)}
          onBlur={() => moveCaret(null)}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            if (!sending && addImages([...event.clipboardData.files])) event.preventDefault();
          }}
        />
      </div>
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
      <div className="composer-options">
        {inWords && <p className="audience" role="status" title={displayFormats().list(called)}>{describeRecipients(called)}</p>}
        {agents.length > 0 && !inWords && (
          <div className="audience">
            <span role="status">{recipients.length > 0 ? 'Le das la palabra a' : 'Darle la palabra a'}</span>
            {agents.map((agent) => {
              const { id, name, color } = agent;
              const isMentioned = mentioned.includes(id);
              const isCalled = recipients.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  className={isCalled ? 'chip on' : 'chip'}
                  style={color ? { ['--agent' as string]: color } : undefined}
                  disabled={sending}
                  aria-pressed={isMentioned}
                  title={describeChip({ room, agent, mentioned: isMentioned, blind, anyMentioned: agents.some((other) => mentioned.includes(other.id)) })}
                  aria-label={`Mencionar a ${name}${isCalled ? ', le das la palabra' : ''}`}
                  onClick={() => mention(name)}
                >
                  <Dot state={chipOf(room, agent).dot === 'away' ? 'away' : 'on'} color={color} />
                  {name}
                  {isCalled && <span aria-hidden="true">✓</span>}
                </button>
              );
            })}
          </div>
        )}
        {(!compact || blind) && (
          <label className={unavailable !== null && !blind ? 'chip blind off' : 'chip blind'} title={BLIND_HELP}>
            <input
              type="checkbox"
              checked={blind}
              disabled={sending || (unavailable !== null && !blind)}
              aria-description={unavailable ? `${BLIND_HELP} No está disponible: ${unavailable}.` : BLIND_HELP}
              onChange={(event) => setBlind(event.target.checked)}
            />
            A ciegas
          </label>
        )}
        <div className="composer-actions">
          <button
            type="button"
            className="plain"
            disabled={sending || images.length >= MAX_IMAGES}
            title={`Adjuntar imágenes PNG, JPEG, WEBP o GIF, hasta ${MAX_IMAGES} de 5 MB. También podés pegarlas o arrastrarlas.`}
            onClick={() => fileRef.current?.click()}
          >
            Imagen
          </button>
          <button
            type="submit"
            className="primary"
            disabled={!canSend}
            title={uploading ? 'Esperá a que terminen de subir las imágenes' : 'Enter envía. Shift+Enter agrega una línea.'}
          >
            Enviar
          </button>
        </div>
      </div>
      {!compact && (
        <p className="hint">
          <span>{blindNote}</span>
          <span className="keys"><kbd>Enter</kbd> envía · <kbd>Shift</kbd> <kbd>Enter</kbd> agrega una línea</span>
        </p>
      )}
      {quiet && <p className="muted quiet-agents" role="status">{quiet}</p>}
      {problem && <p className="error" role="alert">{t.textKept({ problem })}</p>}
    </form>
  );
}
