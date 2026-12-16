import { useState, type FormEvent } from 'react';
import type { Participant, Room } from '../shared/types.ts';
import { createRoom } from './api.ts';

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
  onSelect: (id: string) => void;
  onCreated: (room: Room) => void;
}

export function RoomList({ rooms, activeId, onSelect, onCreated }: RoomListProps) {
  return (
    <nav className="sidebar" aria-label="Salas">
      <div className="sidebar-title">
        <span>Salas</span>
        <span className="mono muted">{location.host}</span>
      </div>
      <NewRoom onCreated={onCreated} />
      <ul className="room-list">
        {rooms.map((room) => (
          <li key={room.id}>
            <button
              className="room"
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
    </nav>
  );
}

function NewRoom({ onCreated }: { onCreated: (room: Room) => void }) {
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
    if (!name.trim() || busy) return;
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
      <button className="new-room" onClick={() => setOpen(true)}>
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
        <button type="submit" className="primary" disabled={!name.trim() || busy}>Crear</button>
        <button type="button" className="secondary" onClick={close}>Cancelar</button>
      </div>
    </form>
  );
}
