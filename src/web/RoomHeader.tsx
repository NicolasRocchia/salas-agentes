import { useRef, useState, type ReactNode } from 'react';
import { isMoving } from '../shared/moving.ts';
import type { Room } from '../shared/types.ts';
import { Agents } from './Agents.tsx';
import { pauseRoom, resumeRoom, stopRoom } from './api.ts';
import { isLinked } from './metasala.ts';
import { RoomSettings } from './RoomSettings.tsx';
import { GO_TO_KEY, SEARCH_KEY } from './shortcuts.ts';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

const MENU_ID = 'room-actions';

interface RoomHeaderProps {
  room: Room;
  compact: boolean;
  sidebarButton: ReactNode;
  panelButton: ReactNode;
  onMesa: () => void;
  onSearch: () => void;
  onGoTo: (() => void) | null;
}

export function RoomHeader({ room, compact, sidebarButton, panelButton, onMesa, onSearch, onGoTo }: RoomHeaderProps) {
  const { roomHeader: t, status, goToRoom, keys } = useTexts();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { busy, problem, run } = useAction();
  const menuRef = useRef<HTMLDivElement>(null);
  const agents = room.participants.filter(({ adapter }) => adapter !== 'human');
  const mesa = isLinked(room) ? t.mesa : t.connect;
  // Al cerrarse, el menú le devuelve el foco a su botón: lo que se abra después vuelve ahí.
  const fromMenu = (action: () => void) => () => {
    menuRef.current?.hidePopover();
    action();
  };

  // Un solo árbol para las dos formas: si React volviera a montar Agents, se perdería el rol que se está escribiendo.
  return (
    <>
      <header className={compact ? 'chat-header compact' : 'chat-header'}>
        {!compact && sidebarButton}
        <div className="chat-title">
          <h1 title={room.name}>{room.name}</h1>
          <Agents room={room} agents={agents} />
          {problem && <p className="error" role="alert">{problem}</p>}
        </div>
        {!compact && (
          <div className="chat-actions">
            {!room.archived && (
              <>
                <button className="plain wide-only" aria-haspopup="dialog" title={t.mesaHelp} onClick={onMesa}>
                  {mesa}
                </button>
                <button className="plain mid-only" aria-haspopup="dialog" title={t.settingsHelp} onClick={() => setSettingsOpen(true)}>
                  {t.settings}
                </button>
                <button
                  className="plain"
                  disabled={busy}
                  title={room.paused ? status.resumeTitle : t.pauseHelp}
                  onClick={() => run(() => (room.paused ? resumeRoom : pauseRoom)(room.id))}
                >
                  {room.paused ? status.resume : t.pause}
                </button>
                <button
                  className={isMoving(room) ? 'plain danger stop' : 'plain danger stop calm'}
                  title={t.stopHelp}
                  disabled={busy || room.status === 'stopped'}
                  onClick={() => run(() => stopRoom(room.id))}
                >
                  {t.stop}
                </button>
              </>
            )}
            <button className="plain more" aria-label={t.more} title={t.more} popoverTarget={MENU_ID}>
              ⋯
            </button>
            <div ref={menuRef} id={MENU_ID} className="room-menu" popover="auto">
              {!room.archived && (
                <>
                  <button className="narrow-only" aria-haspopup="dialog" title={t.mesaHelp} onClick={fromMenu(onMesa)}>
                    {mesa}
                  </button>
                  <button className="tight-only" aria-haspopup="dialog" title={t.settingsHelp} onClick={fromMenu(() => setSettingsOpen(true))}>
                    {t.settings}
                  </button>
                </>
              )}
              <button onClick={fromMenu(onSearch)}>
                {t.search} <span className="keys" aria-hidden="true"><kbd>{keys.ctrl}</kbd> <kbd>{SEARCH_KEY}</kbd></span>
              </button>
              {onGoTo && (
                <button aria-haspopup="dialog" onClick={fromMenu(onGoTo)}>
                  {goToRoom.open} <span className="keys" aria-hidden="true"><kbd>{keys.ctrl}</kbd> <kbd>{GO_TO_KEY}</kbd></span>
                </button>
              )}
            </div>
          </div>
        )}
        {!compact && panelButton}
      </header>
      {!compact && settingsOpen && <RoomSettings room={room} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
