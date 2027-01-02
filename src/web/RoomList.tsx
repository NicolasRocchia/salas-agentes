import { useEffect, useImperativeHandle, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { MAKER } from '../shared/network.ts';
import type { Room } from '../shared/types.ts';
import { createRoom, fetchMe, renameMe } from './api.ts';
import { focusFirst } from './focus.ts';
import { Glyph } from './Glyph.tsx';
import { describeInbox, waitingRooms } from './inbox.ts';
import { NameForm } from './NameForm.tsx';
import { useUnsentReplies } from './replies.ts';
import { Rich } from './Rich.tsx';
import { RoomRow } from './RoomRow.tsx';
import { combo, NEXT_WAITING_KEY } from './shortcuts.ts';
import type { Unread } from './unread.ts';
import { UpdateNotice } from './UpdateNotice.tsx';
import { useTexts } from './useTexts.ts';

export interface RoomListHandle {
  showArchived: () => void;
  startRoom: () => void;
}

interface RoomListProps {
  ref?: Ref<RoomListHandle>;
  className: string;
  inert: boolean;
  rooms: Room[];
  archived: Room[];
  activeId: string | undefined;
  unread: Record<string, Unread | null>;
  disabled: boolean;
  onSelect: (id: string) => void;
  onCreated: (room: Room) => void;
  inboxOpen: boolean;
  // null mientras no se puede cambiar de sala.
  onNextTurn: (() => void) | null;
}

export function RoomList({ ref, className, inert, rooms, archived, activeId, unread, disabled, onSelect, onCreated, inboxOpen, onNextTurn }: RoomListProps) {
  const { rooms: t, keys } = useTexts();
  const [showingArchived, setShowingArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  useImperativeHandle(ref, () => ({ showArchived: () => setShowingArchived(true), startRoom: () => setCreating(true) }), []);
  const movingRef = useRef<string | null>(null);
  useEffect(() => {
    // La fila que tenía el foco se fue de su lista.
    if (movingRef.current && document.activeElement === document.body) focusFirst([`#room-${movingRef.current}`, '.archived-rooms > button']);
    movingRef.current = null;
  }, [archived.length]);
  const waiting = waitingRooms(rooms).length;
  const unsent = useUnsentReplies(rooms).length;
  // Siempre ocupa su renglón: si apareciera y se fuera, la lista saltaría justo cuando un agente pide algo.
  const inbox =
    waiting === 0 && unsent === 0 ? (
      <span className="inbox muted">{describeInbox(0)}</span>
    ) : (
      <button className="inbox" aria-current={inboxOpen || undefined} disabled={disabled || !onNextTurn} title={t.showInbox({ shortcut: combo(keys.ctrl, NEXT_WAITING_KEY) })} onClick={onNextTurn ?? undefined}>
        {waiting > 0 && <Glyph kind="turn" />}
        <span className={waiting > 0 ? 'inbox-text your-turn-mark' : 'inbox-text'}>{waiting > 0 ? describeInbox(waiting) : t.unsentReplies({ count: unsent })}</span>
        <span className="keys" aria-hidden="true"><kbd>{keys.ctrl}</kbd> <kbd>{NEXT_WAITING_KEY}</kbd></span>
      </button>
    );
  const row = (room: Room) => (
    <RoomRow
      key={room.id}
      room={room}
      active={room.id === activeId}
      unread={unread[room.id] ?? null}
      disabled={disabled}
      onSelect={() => onSelect(room.id)}
      onMove={() => (movingRef.current = room.id)}
    />
  );
  return (
    <nav id="room-list" className={`sidebar${className}`} inert={inert} aria-label={t.title}>
      <NewRoom open={creating} setOpen={setCreating} disabled={disabled} inbox={rooms.length > 0 && inbox} onCreated={onCreated} />
      <ul className="room-list">
        {rooms.map(row)}
        {archived.length > 0 && (
          <li className="archived-rooms">
            <button className="plain" aria-expanded={showingArchived} onClick={() => setShowingArchived(!showingArchived)}>
              {t.archived({ count: archived.length })}
            </button>
            {showingArchived && <ul>{archived.map(row)}</ul>}
          </li>
        )}
      </ul>
      <div className="sidebar-foot">
        <UpdateNotice />
        <YourName />
        <p className="muted">
          <Rich parts={t.poweredBy.parts({ company: <a href={MAKER.url} target="_blank" rel="noopener noreferrer">{MAKER.name}</a> })} />
        </p>
      </div>
    </nav>
  );
}

function YourName() {
  const t = useTexts().rooms;
  const [name, setName] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const closedRef = useRef(false);

  useEffect(() => {
    fetchMe().then(({ name }) => setName(name)).catch(() => {});
  }, []);

  if (name === null) return null;

  if (editing) {
    return (
      <NameForm
        id="your-name"
        label={t.yourNameHelp}
        initial={name}
        maxLength={32}
        onSave={async (draft) => setName((await renameMe(draft)).name)}
        onClose={() => {
          closedRef.current = true;
          setEditing(false);
        }}
      />
    );
  }
  return (
    <button className="plain your-name" autoFocus={closedRef.current} title={t.renameYou} onClick={() => setEditing(true)}>
      <Rich parts={t.yourName.parts({ name: <span>{name}</span> })} />
    </button>
  );
}

interface NewRoomProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  disabled: boolean;
  inbox: ReactNode;
  onCreated: (room: Room) => void;
}

function NewRoom({ open, setOpen, disabled, inbox, onCreated }: NewRoomProps) {
  const { rooms: t, actions } = useTexts();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const closedRef = useRef(false);

  const close = () => {
    closedRef.current = true;
    setOpen(false);
    setName('');
    setFailed(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy || disabled) return;
    setBusy(true);
    setFailed(false);
    try {
      onCreated(await createRoom(name));
      close();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const title = <span title={location.host}>{t.title}</span>;
  if (!open) {
    return (
      <div className="sidebar-title">
        {title}
        <button className="plain" autoFocus={closedRef.current} disabled={disabled} aria-label={t.newRoom} onClick={() => setOpen(true)}>
          {t.new}
        </button>
        {inbox}
      </div>
    );
  }
  return (
    <>
      <div className="sidebar-title">
        {title}
        {inbox}
      </div>
      <form className="new-room-form" onSubmit={submit}>
        <label htmlFor="room-name">{t.name}</label>
        <input
          id="room-name"
          autoFocus
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && close()}
        />
        {failed && <p className="error" role="alert">{t.createFailed}</p>}
        <div className="row">
          <button type="submit" className="primary" disabled={!name.trim() || busy || disabled}>{actions.create}</button>
          <button type="button" className="secondary" onClick={close}>{actions.cancel}</button>
        </div>
      </form>
    </>
  );
}
