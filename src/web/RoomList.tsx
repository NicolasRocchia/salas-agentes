import { useEffect, useState, type FormEvent } from 'react';
import type { Participant, Room } from '../shared/types.ts';
import { createRoom, fetchMe, renameMe } from './api.ts';
import { UpdateNotice } from './UpdateNotice.tsx';

function describeStatus({ turn, paused, status }: Room): string {
  if (turn) return 'en curso';
  if (paused) return 'en pausa';
  if (status === 'limit') return 'en el tope';
  return status === 'stopped' ? 'detenida' : 'sin actividad';
}

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

function describeParticipants(participants: Participant[]): string {
  const agents = participants.filter((participant) => participant.adapter !== 'human');
  return agents.length > 0
    ? listFormat.format([...agents.map((agent) => agent.name), 'vos'])
    : 'Solo vos';
}

interface RoomListProps {
  rooms: Room[];
  activeId: string | undefined;
  disabled: boolean;
  onSelect: (id: string) => void;
  onCreated: (room: Room) => void;
}

export function RoomList({ rooms, activeId, disabled, onSelect, onCreated }: RoomListProps) {
  return (
    <nav className="sidebar" aria-label="Salas">
      <div className="sidebar-title">
        <span>Salas</span>
        <span className="mono muted">{location.host}</span>
      </div>
      <NewRoom disabled={disabled} onCreated={onCreated} />
      <ul className="room-list">
        {rooms.map((room) => (
          <li key={room.id}>
            <button
              className="room"
              disabled={disabled}
              aria-current={room.id === activeId ? 'page' : undefined}
              onClick={() => onSelect(room.id)}
            >
              <span className="room-heading">
                <span className="room-name">{room.name}</span>
                <span className={room.turn ? 'room-status running' : 'room-status'}>{describeStatus(room)}</span>
              </span>
              <span className="muted">{describeParticipants(room.participants)}</span>
            </button>
          </li>
        ))}
      </ul>
      <UpdateNotice />
      <YourName />
    </nav>
  );
}

function YourName() {
  const [name, setName] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    fetchMe().then(({ name }) => setName(name)).catch(() => {});
  }, []);

  if (name === null) return null;

  const close = () => {
    setEditing(false);
    setProblem('');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim() || busy) return;
    setBusy(true);
    setProblem('');
    try {
      setName((await renameMe(draft.trim())).name);
      close();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!editing) {
    return (
      <div className="your-name">
        <span className="muted">Tu nombre: <strong>{name}</strong></span>
        <button
          className="small"
          onClick={() => {
            setDraft(name);
            setEditing(true);
          }}
        >
          Cambiar
        </button>
      </div>
    );
  }
  return (
    <form className="your-name-form" onSubmit={submit}>
      <label htmlFor="your-name">Tu nombre en las salas. Los agentes te mencionan con @ y este nombre.</label>
      <input
        id="your-name"
        autoFocus
        maxLength={32}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && close()}
      />
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="row">
        <button type="submit" className="primary" disabled={!draft.trim() || busy}>Guardar</button>
        <button type="button" className="secondary" onClick={close}>Cancelar</button>
      </div>
    </form>
  );
}

function NewRoom({ disabled, onCreated }: { disabled: boolean; onCreated: (room: Room) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const close = () => {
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

  if (!open) {
    return (
      <button className="new-room" disabled={disabled} onClick={() => setOpen(true)}>
        + Nueva sala
      </button>
    );
  }
  return (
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
  );
}
