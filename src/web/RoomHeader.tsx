import { useRef, type ReactNode } from 'react';
import { isMoving } from '../shared/moving.ts';
import type { Room } from '../shared/types.ts';
import { AgentsButton } from './Agents.tsx';
import { pauseRoom, resumeRoom, stopRoom } from './api.ts';
import { isLinked } from './metasala.ts';
import { GO_TO_KEY, SEARCH_KEY } from './shortcuts.ts';
import { useAction } from './useAction.ts';
import type { SheetName } from './useSheet.ts';
import { useTexts } from './useTexts.ts';

const MENU_ID = 'room-actions';

interface RoomHeaderProps {
  room: Room;
  compact: boolean;
  sidebarButton: ReactNode;
  // La hoja que está a la vista.
  sheet: SheetName | null;
  onSheet: (name: SheetName) => void;
  onMesa: () => void;
  onSearch: () => void;
  onGoTo: (() => void) | null;
}

export function RoomHeader({ room, compact, sidebarButton, sheet, onSheet, onMesa, onSearch, onGoTo }: RoomHeaderProps) {
  const { roomHeader: t, status, goToRoom, keys, frame } = useTexts();
  const { busy, problem, run } = useAction();
  const menuRef = useRef<HTMLDivElement>(null);
  const agents = room.participants.filter(({ adapter }) => adapter !== 'human');
  const mesa = isLinked(room) ? t.mesa : t.connect;
  const sheets: SheetName[] = ['document', ...(room.editor !== null || room.pendingChanges > 0 ? ['changes' as const] : []), ...(room.archived ? [] : ['settings' as const])];
  // Al cerrarse, el menú le devuelve el foco a su botón: lo que se abra después vuelve ahí.
  const fromMenu = (action: () => void) => () => {
    menuRef.current?.hidePopover();
    action();
  };

  const sheetButton = (name: SheetName, className: string, onClick: () => void) => (
    <button
      key={name}
      className={className}
      title={name === 'settings' ? t.settingsHelp : undefined}
      aria-expanded={sheet === name}
      aria-controls="room-sheet"
      data-sheet={name}
      onClick={onClick}
    >
      {frame.sheets[name]}
      {name === 'changes' && room.pendingChanges > 0 && <span className="sheet-count"> {room.pendingChanges}</span>}
    </button>
  );

  return (
    <div className="chat-top">
      <header className={compact ? 'chat-header compact' : 'chat-header'}>
        {!compact && sidebarButton}
        <div className="chat-title">
          <h1 title={room.name}>{room.name}</h1>
          <AgentsButton room={room} agents={agents} expanded={sheet === 'agents'} onOpen={compact ? null : () => onSheet('agents')} />
          {problem && <p className="error" role="alert">{problem}</p>}
        </div>
        {!compact && (
          <div className="chat-actions">
            {sheets.map((name) => sheetButton(name, name === 'settings' ? 'plain wide-only' : 'plain mid-only', () => onSheet(name)))}
            {!room.archived && (
              <>
                <span className="actions-divider mid-only" />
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
              {sheets.map((name) => sheetButton(name, name === 'settings' ? 'narrow-only' : 'tight-only', fromMenu(() => onSheet(name))))}
              {!room.archived && (
                <button aria-haspopup="dialog" title={t.mesaHelp} onClick={fromMenu(onMesa)}>{mesa}</button>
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
      </header>
    </div>
  );
}
