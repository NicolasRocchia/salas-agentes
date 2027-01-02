import { useRef, useState } from 'react';
import { displayFormats } from '../shared/formats.ts';
import { isMoving } from '../shared/moving.ts';
import { texts } from '../shared/texts/index.ts';
import type { Participant, Room } from '../shared/types.ts';
import { archiveRoom, renameRoom, restoreRoom } from './api.ts';
import { isSecondClick } from './clicks.ts';
import { useHasUnsent } from './draft.ts';
import { Glyph } from './Glyph.tsx';
import { glyphOf } from './inbox.ts';
import { NameForm } from './NameForm.tsx';
import type { Unread } from './unread.ts';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';
import { rowSummary } from './yourTurn.ts';

function describeState({ turn, run, paused, status }: Room): string {
  const t = texts().rooms.state;
  if (turn || run?.state === 'running') return t.running;
  if (paused) return t.paused;
  if (status === 'limit') return t.limit;
  return status === 'stopped' ? t.stopped : '';
}

function describeParticipants(participants: Participant[]): string {
  const t = texts().rooms;
  const agents = participants.filter((participant) => participant.adapter !== 'human');
  return agents.length > 0 ? displayFormats().list([...agents.map((agent) => agent.name), t.you]) : t.onlyYou;
}

export function RoomNews({ room, unread }: { room: Room; unread: Unread | null }) {
  const t = useTexts().rooms;
  const yourTurn = rowSummary(room);
  const news = yourTurn ? t.yourTurn({ summary: yourTurn }) : unread && t.unread[unread];
  return news ? <span className={yourTurn ? 'room-unread your-turn-mark' : 'room-unread'}>{news}</span> : null;
}

export function DraftMark({ room }: { room: Room }) {
  const t = useTexts().rooms;
  return useHasUnsent(room) ? <span className="muted"> · {t.draft}</span> : null;
}

interface RoomRowProps {
  room: Room;
  active: boolean;
  unread: Unread | null;
  disabled: boolean;
  onSelect: () => void;
  // Se va a archivar o a restaurar: la fila pasa a la otra lista.
  onMove: () => void;
}

export function RoomRow({ room, active, unread, disabled, onSelect, onMove }: RoomRowProps) {
  const t = useTexts().rooms;
  const [renaming, setRenaming] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { busy, problem, run } = useAction();
  const closedRef = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = `room-menu-${room.id}`;
  const state = room.archived ? '' : describeState(room);
  const glyph = room.archived ? null : glyphOf(room, unread);
  const move = (send: (roomId: string) => Promise<Room>) => {
    menuRef.current?.hidePopover();
    onMove();
    void run(() => send(room.id));
  };

  if (renaming) {
    return (
      <li>
        <NameForm
          id={`room-name-${room.id}`}
          label={t.name}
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
      <button id={`room-${room.id}`} className="room" disabled={disabled} aria-current={active ? 'page' : undefined} onClick={onSelect}>
        {glyph && <Glyph kind={glyph} />}
        <span className={unread ? 'room-name unread' : 'room-name'}>
          {room.name}
          {!active && !room.archived && <DraftMark room={room} />}
        </span>
        <span className="muted">
          {state && <span className={room.turn ? 'room-status running' : 'room-status'}>{state} </span>}
          {describeParticipants(room.participants)}
        </span>
        <RoomNews room={room} unread={unread} />
      </button>
      <button className="room-more" autoFocus={closedRef.current} aria-label={t.optionsOf({ name: room.name })} title={t.options} popoverTarget={menuId}>
        ⋯
      </button>
      <div ref={menuRef} id={menuId} className="room-menu" popover="auto" onToggle={({ newState }) => newState === 'closed' && setConfirming(false)}>
        {room.archived ? (
          <button disabled={busy} onClick={() => move(restoreRoom)}>{t.restore}</button>
        ) : (
          <>
            <button
              onClick={() => {
                menuRef.current?.hidePopover();
                setRenaming(true);
              }}
            >
              {t.rename}
            </button>
            <button
              disabled={busy}
              title={t.archiveHelp}
              onClick={(event) => {
                if (isMoving(room) && !confirming) setConfirming(true);
                else if (!isSecondClick(event)) move((id) => archiveRoom(id, confirming));
              }}
            >
              {confirming ? t.confirmArchive : t.archive}
            </button>
          </>
        )}
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </li>
  );
}
