import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { Dialog } from './Dialog.tsx';
import { describeRoomsFound, roomsToGo } from './goToRoom.ts';
import { DraftMark, RoomNews } from './RoomRow.tsx';
import type { Unread } from './unread.ts';
import { useTexts } from './useTexts.ts';

const LIST_ID = 'go-to-room-list';

interface GoToRoomProps {
  rooms: Room[];
  activeId: string | undefined;
  unread: Record<string, Unread | null>;
  onPick: (id: string) => void;
  onClose: () => void;
}

export function GoToRoom({ rooms, activeId, unread, onPick, onClose }: GoToRoomProps) {
  const texts = useTexts();
  const t = texts.goToRoom;
  const [typed, setTyped] = useState('');
  const [choice, setChoice] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const options = roomsToGo(rooms, activeId, unread, typed);
  const pinned = options.findIndex(({ id }) => id === choice);
  // Por sala y no por posición, también la primera: la lista se reordena sola cuando llega algo.
  if (pinned === -1 && options.length > 0) setChoice(options[0]!.id);
  const chosen = Math.max(0, pinned);
  const optionId = (index: number) => `${LIST_ID}-${options[index]!.id}`;

  useEffect(() => {
    listRef.current?.children[chosen]?.scrollIntoView({ block: 'nearest' });
  }, [chosen]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || options.length === 0) return;
    const step = { ArrowDown: 1, ArrowUp: options.length - 1 }[event.key];
    if (step !== undefined) setChoice(options[(chosen + step) % options.length]!.id);
    else if (event.key === 'Enter') onPick(options[chosen]!.id);
    else return;
    event.preventDefault();
  };

  return (
    <Dialog titleId="go-to-room-title" onClose={onClose}>
      <div className="dialog-form">
        <div className="dialog-head">
          <h2 id="go-to-room-title">{t.title}</h2>
          <button className="small" onClick={onClose}>{texts.actions.close}</button>
        </div>
        <input
          data-initial-focus
          role="combobox"
          aria-label={texts.rooms.name}
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={LIST_ID}
          aria-activedescendant={options.length > 0 ? optionId(chosen) : undefined}
          placeholder={t.search}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            setChoice(null);
          }}
          onKeyDown={onKeyDown}
        />
        <ul ref={listRef} id={LIST_ID} className="room-options" role="listbox" aria-label={texts.rooms.title} onMouseDown={(event) => event.preventDefault()}>
          {options.map((room, index) => (
            <li
              key={room.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === chosen}
              onMouseMove={() => setChoice(room.id)}
              onClick={() => onPick(room.id)}
            >
              <span>
                {room.name}
                {room.id === activeId ? <span className="muted"> {t.thisRoom}</span> : <DraftMark room={room} />}
              </span>
              <RoomNews room={room} unread={unread[room.id] ?? null} />
            </li>
          ))}
        </ul>
        <p className="muted" role="status">{describeRoomsFound(options.length)}</p>
      </div>
    </Dialog>
  );
}
