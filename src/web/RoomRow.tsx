import { useRef, useState } from 'react';
import type { Participant, Room } from '../shared/types.ts';
import { renameRoom } from './api.ts';
import { Glyph } from './Glyph.tsx';
import { glyphOf } from './inbox.ts';
import { NameForm } from './NameForm.tsx';
import { UNREAD_LABEL, type Unread } from './unread.ts';
import { rowSummary } from './yourTurn.ts';

function describeStatus({ turn, run, paused, status }: Room): string {
  if (turn || run?.state === 'running') return 'En curso';
  if (paused) return 'En pausa';
  if (status === 'limit') return 'En el tope';
  return status === 'stopped' ? 'Detenida' : '';
}

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

function describeParticipants(participants: Participant[]): string {
  const agents = participants.filter((participant) => participant.adapter !== 'human');
  return agents.length > 0
    ? listFormat.format([...agents.map((agent) => agent.name), 'vos'])
    : 'Solo vos';
}

export function RoomNews({ room, unread }: { room: Room; unread: Unread | null }) {
  const yourTurn = rowSummary(room);
  const news = yourTurn ? `Te toca a vos: ${yourTurn}` : unread && UNREAD_LABEL[unread];
  return news ? <span className={yourTurn ? 'room-unread your-turn-mark' : 'room-unread'}>{news}</span> : null;
}

interface RoomRowProps {
  room: Room;
  active: boolean;
  unread: Unread | null;
  disabled: boolean;
  onSelect: () => void;
}

export function RoomRow({ room, active, unread, disabled, onSelect }: RoomRowProps) {
  const [renaming, setRenaming] = useState(false);
  const closedRef = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = `room-menu-${room.id}`;
  const status = describeStatus(room);
  const glyph = glyphOf(room, unread);

  if (renaming) {
    return (
      <li>
        <NameForm
          id={`room-name-${room.id}`}
          label="Nombre de la sala"
          initial={room.name}
          maxLength={80}
          onSave={(name) => renameRoom(room.id, name)}
          onClose={() => {
            closedRef.current = true;
            setRenaming(false);
          }}
        />
      </li>
    );
  }
  return (
    <li className="room-row">
      <button className="room" disabled={disabled} aria-current={active ? 'page' : undefined} onClick={onSelect}>
        {glyph && <Glyph kind={glyph} />}
        <span className={unread ? 'room-name unread' : 'room-name'}>{room.name}</span>
        <span className="muted">
          {status && <span className={room.turn ? 'room-status running' : 'room-status'}>{status}. </span>}
          {describeParticipants(room.participants)}
        </span>
        <RoomNews room={room} unread={unread} />
      </button>
      <button className="room-more" autoFocus={closedRef.current} aria-label={`Opciones de ${room.name}`} title="Opciones" popoverTarget={menuId}>
        ⋯
      </button>
      <div ref={menuRef} id={menuId} className="room-menu" popover="auto">
        <button
          onClick={() => {
            menuRef.current?.hidePopover();
            setRenaming(true);
          }}
        >
          Cambiar nombre
        </button>
      </div>
    </li>
  );
}
