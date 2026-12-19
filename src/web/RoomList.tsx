import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { createRoom, fetchMe, renameMe } from './api.ts';
import { NameForm } from './NameForm.tsx';
import { RoomRow } from './RoomRow.tsx';
import type { Unread } from './unread.ts';
import { UpdateNotice } from './UpdateNotice.tsx';

interface RoomListProps {
  className: string;
  inert: boolean;
  rooms: Room[];
  activeId: string | undefined;
  unread: Record<string, Unread | null>;
  disabled: boolean;
  onSelect: (id: string) => void;
  onCreated: (room: Room) => void;
}

export function RoomList({ className, inert, rooms, activeId, unread, disabled, onSelect, onCreated }: RoomListProps) {
  return (
    <nav id="room-list" className={`sidebar${className}`} inert={inert} aria-label="Salas">
      <NewRoom disabled={disabled} onCreated={onCreated} />
      <ul className="room-list">
        {rooms.map((room) => (
          <RoomRow
            key={room.id}
            room={room}
            active={room.id === activeId}
            unread={unread[room.id] ?? null}
            disabled={disabled}
            onSelect={() => onSelect(room.id)}
          />
        ))}
      </ul>
      <div className="sidebar-foot">
        <UpdateNotice />
        <YourName />
        <p className="muted">
          Powered by <a href="https://pelatech.com.ar" target="_blank" rel="noopener noreferrer">Pelatech</a>
        </p>
      </div>
    </nav>
  );
}

function YourName() {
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
        label="Tu nombre en las salas. Los agentes te mencionan con @ y este nombre."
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
    <button className="plain your-name" autoFocus={closedRef.current} title="Cambiar tu nombre" onClick={() => setEditing(true)}>
      Tu nombre: <span>{name}</span>
    </button>
  );
}

function NewRoom({ disabled, onCreated }: { disabled: boolean; onCreated: (room: Room) => void }) {
  const [open, setOpen] = useState(false);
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

  const title = <span title={location.host}>Salas</span>;
  if (!open) {
    return (
      <div className="sidebar-title">
        {title}
        <button className="plain" autoFocus={closedRef.current} disabled={disabled} aria-label="Nueva sala" onClick={() => setOpen(true)}>
          Nueva
        </button>
      </div>
    );
  }
  return (
    <>
      <div className="sidebar-title">{title}</div>
      <form className="new-room-form" onSubmit={submit}>
        <label htmlFor="room-name">Nombre de la sala</label>
        <input
          id="room-name"
          autoFocus
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && close()}
        />
        {failed && <p className="error" role="alert">No se pudo crear la sala. Probá de nuevo.</p>}
        <div className="row">
          <button type="submit" className="primary" disabled={!name.trim() || busy || disabled}>Crear</button>
          <button type="button" className="secondary" onClick={close}>Cancelar</button>
        </div>
      </form>
    </>
  );
}
