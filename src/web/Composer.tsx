import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
import { ADAPTERS } from '../shared/adapters.ts';
import { displayFormats } from '../shared/formats.ts';
import { mentionedIds, newMentions, recipientsOf } from '../shared/recipients.ts';
import type { Texts } from '../shared/texts/index.ts';
import { MAX_MESSAGE_CHARS, type Participant, type Room } from '../shared/types.ts';
import { chipOf } from './agentState.ts';
import { postMessage, Refusal, uploadImage } from './api.ts';
import { describeChip, describeQuiet, describeRecipients } from './audience.ts';
import { complete, completionAt } from './completion.ts';
import { Completions } from './Completions.tsx';
import { Dot } from './Glyph.tsx';
import { changeUnsent, messageKey, useUnsent, type Attempt, type PendingImage } from './draft.ts';
import { prepare, type Prepared } from './prepared.ts';
import { Rich } from './Rich.tsx';
import { useNow } from './useNow.ts';
import { shown, type Kept } from './useProblem.ts';
import { useTexts } from './useTexts.ts';

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/gif';

// Fuera del componente, como las imágenes: cambiar de sala no corta una subida, y al volver se la puede quitar.
const uploads = new Map<string, AbortController>();

const ROOM_ARCHIVED = 'room_archived' satisfies keyof Texts['errors'];
const saysArchived = (kept: Kept) => kept !== '' && 'error' in kept && kept.error instanceof Refusal && kept.error.problem?.code === ROOM_ARCHIVED;

const COMPLETIONS_ID = 'completions';

const launchedIn = ({ participants }: Room) => participants.filter(({ adapter }) => Object.hasOwn(ADAPTERS, adapter));

function whyNotBlind(room: Room): keyof Texts['composer']['blindReasons'] | null {
  const { turn, queue, status, run } = room;
  if (turn || (queue.length > 0 && status !== 'limit')) return queue.length > 0 ? 'turnsLeft' : 'turn';
  if (run?.state === 'running') return 'run';
  return launchedIn(room).filter(({ muted }) => !muted).length < 2 ? 'fewUnmuted' : null;
}

interface ComposerProps {
  room: Room;
  compact: boolean;
  takesFocus: boolean;
  // Lo que todavía no entró al campo: durante un envío espera, para no perderse.
  prepared: Prepared[];
  onPreparedUsed: (used: Prepared[]) => void;
  greeting: string | null;
  onGreetingUsed: () => void;
  onSend: () => void;
}

export function Composer({ room, compact, takesFocus, prepared, onPreparedUsed, greeting, onGreetingUsed, onSend }: ComposerProps) {
  const roomId = room.id;
  const [draft, setDraft] = useState(() => localStorage.getItem(messageKey(roomId)) ?? greeting ?? '');
  useEffect(() => {
    if (!greeting) return;
    if (localStorage.getItem(messageKey(roomId)) === null) localStorage.setItem(messageKey(roomId), greeting);
    onGreetingUsed();
  }, []);
  const texts = useTexts();
  const { composer: t, keys, problems } = texts;
  const { images, blind, sending, emptied, problem: kept, unconfirmed } = useUnsent(roomId);
  const offersBlind = blind || launchedIn(room).length >= 2;
  const problem = shown(texts, kept);
  const setProblem = (next: Kept) => changeUnsent(roomId, () => ({ problem: next }));
  const setImages = (change: (images: PendingImage[]) => PendingImage[]) => changeUnsent(roomId, ({ images }) => ({ images: change(images) }));
  const [seen, setSeen] = useState(emptied);
  if (seen !== emptied) {
    setSeen(emptied);
    setDraft('');
  }
  // Al salir de la sala se va el aviso que ya se vio. El de algo que falla después queda hasta volver, salvo el de una sala archivada: si el campo está a la vista, ya la restauraron.
  useLayoutEffect(() => {
    if (saysArchived(kept)) setProblem('');
    return () => setProblem('');
  }, []);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploading = images.some(({ id }) => id === null);
  const canSend = (draft.trim() !== '' || images.length > 0) && !uploading && !sending;
  // Si cambió algo, mandarlo es otro mensaje.
  const isRepeat =
    unconfirmed !== null && unconfirmed.body === draft && unconfirmed.blind === blind && String(unconfirmed.attachments) === String(images.map(({ id }) => id));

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
      uploads.set(key, upload);
      uploadImage(roomId, file, upload.signal)
        .then(({ id }) => setImages((current) => current.map((image) => (image.key === key ? { ...image, id } : image))))
        .catch((error: unknown) => {
          URL.revokeObjectURL(preview);
          if (upload.signal.aborted) return;
          setImages((current) => current.filter((image) => image.key !== key));
          setProblem(error instanceof TypeError ? { say: ({ composer }) => composer.uploadFailed } : { error });
        })
        .finally(() => uploads.delete(key));
    }
    return true;
  };

  const removeImage = (key: string) => {
    // Si todavía sube, se corta: su falla avisaría de una imagen que ya no está.
    uploads.get(key)?.abort();
    const removed = images.find((image) => image.key === key);
    if (removed) URL.revokeObjectURL(removed.preview);
    setImages((current) => current.filter((image) => image.key !== key));
  };

  const onDrop = (event: DragEvent) => {
    if (sending || !addImages([...event.dataTransfer.files])) return;
    event.preventDefault();
  };
  const caretRef = useRef<number | null>(null);
  const unavailable = whyNotBlind(room);
  const reason = unavailable && t.blindReasons[unavailable];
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
  const blindNote = offersBlind && (blind ? t.blindOn : reason && t.blindOff({ reason }));
  const quiet = draft.trim() === '' && images.length === 0 ? null : describeQuiet(room.participants, recipients, mentioned, now);
  const enter = <kbd>{keys.enter}</kbd>;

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

  const empty = (body: string) => {
    // Otra ventana pudo guardar ahí su propio borrador.
    if (localStorage.getItem(messageKey(roomId)) === body) localStorage.setItem(messageKey(roomId), '');
    for (const { preview } of images) URL.revokeObjectURL(preview);
    changeUnsent(roomId, ({ emptied }) => ({ images: [], blind: false, sending: false, emptied: emptied + 1, problem: '', unconfirmed: null }));
  };

  const send = async () => {
    if (!canSend) return;
    const attempt: Attempt = isRepeat ? unconfirmed : { body: draft, clientId: crypto.randomUUID(), blind, attachments: images.map(({ id }) => id!) };
    changeUnsent(roomId, () => ({ sending: true, problem: '' }));
    onSend();
    try {
      await postMessage(roomId, attempt);
      empty(attempt.body);
    } catch (error) {
      // Un rechazo habla solo de este envío: si era un reintento, el primero sigue sin confirmar.
      changeUnsent(roomId, () => ({ sending: false, ...(error instanceof Refusal ? { problem: { error } } : { unconfirmed: attempt }) }));
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (onCompletionKey(event)) return;
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    // El Enter que activó un botón puede seguir apretado cuando el foco llega al campo.
    if (!event.repeat) void send();
  };

  const chips = agents.map((agent) => {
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
        aria-label={isCalled ? t.mentionCalling({ name }) : t.mention({ name })}
        onClick={() => mention(name)}
      >
        <Dot state={chipOf(room, agent, now).dot === 'away' ? 'away' : 'on'} color={color} />
        {name}
        {isCalled && <span aria-hidden="true">✓</span>}
      </button>
    );
  });

  return (
    <form
      className={isRepeat ? 'composer unconfirmed' : 'composer'}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void send();
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={onDrop}
    >
      <label htmlFor="message" className="sr-only">{t.label}</label>
      <div className="composer-card">
        {images.length > 0 && (
          <ul className="composer-images" aria-label={t.images}>
            {images.map(({ key, preview, id }) => (
              <li key={key} className={id === null ? 'uploading' : undefined}>
                <img src={preview} alt={id === null ? t.imageUploading : t.imageReady} />
                <button type="button" className="small" disabled={sending} aria-label={t.removeImage} onClick={() => removeImage(key)}>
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
            autoFocus={takesFocus && agents.length > 0}
            rows={1}
            maxLength={MAX_MESSAGE_CHARS}
            placeholder={t.placeholder}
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
              <Rich
                parts={(recipients.length > 0 ? t.calling : t.call).parts({ agents: <>{chips}</> })}
                text={(said) => <span role="status">{said}</span>}
              />
            </div>
          )}
          {offersBlind && (!compact || blind) && (
            <label className={unavailable !== null && !blind ? 'chip blind off' : 'chip blind'} title={t.blindHelp}>
              <input
                type="checkbox"
                checked={blind}
                disabled={sending || (unavailable !== null && !blind)}
                aria-description={reason ? t.blindHelpOff({ help: t.blindHelp, reason }) : t.blindHelp}
                onChange={({ target }) => changeUnsent(roomId, () => ({ blind: target.checked }))}
              />
              {t.blind}
            </label>
          )}
          <div className="composer-actions">
            <button
              type="button"
              className="plain"
              disabled={sending || images.length >= MAX_IMAGES}
              title={t.attachTitle({ count: MAX_IMAGES })}
              onClick={() => fileRef.current?.click()}
            >
              {t.attach}
            </button>
            <button
              type="submit"
              className="primary"
              disabled={!canSend}
              title={uploading ? t.waitUploads : t.sendTitle}
            >
              {t.send}
            </button>
          </div>
        </div>
      </div>
      {!compact && (
        <p className="hint">
          <span>{blindNote}</span>
          <span className="keys"><Rich parts={t.sendKeys.parts({ enter })} /> · <Rich parts={t.lineKeys.parts({ shift: <kbd>{keys.shift}</kbd>, enter })} /></span>
        </p>
      )}
      {quiet && <p className="muted quiet-agents" role="status">{quiet}</p>}
      {isRepeat && !sending && (
        <div className="failed" role="alert">
          <p className="error">{t.unconfirmed}</p>
          <div className="failed-actions">
            <button type="submit" className="secondary" onClick={() => inputRef.current?.focus()}>{t.resend}</button>
            <button
              type="button"
              className="plain"
              onClick={() => {
                empty(draft);
                inputRef.current?.focus();
              }}
            >
              {t.discard}
            </button>
          </div>
        </div>
      )}
      {problem && <p className="error" role="alert">{problems.textKept({ problem })}</p>}
    </form>
  );
}
