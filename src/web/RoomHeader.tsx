import { useRef, useState, type ReactNode } from 'react';
import type { Room } from '../shared/types.ts';
import { Agents } from './Agents.tsx';
import { pauseRoom, resumeRoom, stopRoom } from './api.ts';
import { isLinked } from './metasala.ts';
import { RoomSettings } from './RoomSettings.tsx';
import { useAction } from './useAction.ts';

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

// Detener corta un turno, una corrida y a los que iban a seguir solos. En pausa o en el tope nadie sigue solo.
const isMoving = ({ turn, run, queue, paused, status }: Room): boolean =>
  turn !== null || run?.state === 'running' || (queue.length > 0 && !paused && status !== 'limit');

export function RoomHeader({ room, compact, sidebarButton, panelButton, onMesa, onSearch, onGoTo }: RoomHeaderProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { busy, problem, run } = useAction();
  const menuRef = useRef<HTMLDivElement>(null);
  const agents = room.participants.filter(({ adapter }) => adapter !== 'human');
  const mesa = isLinked(room) ? 'Mesa' : 'Conectar con otras salas';
  const mesaHelp = 'Une esta sala con las de otras personas, en una mesa compartida';
  const settingsHelp = 'Repo, reglas y avisos de esta sala';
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
            <button className="plain wide-only" aria-haspopup="dialog" title={mesaHelp} onClick={onMesa}>
              {mesa}
            </button>
            <button className="plain mid-only" aria-haspopup="dialog" title={settingsHelp} onClick={() => setSettingsOpen(true)}>
              Ajustes
            </button>
            <button
              className="plain"
              disabled={busy}
              title={room.paused ? 'Quita la pausa' : 'Deja terminar el turno y frena lo que sigue'}
              onClick={() => run(() => (room.paused ? resumeRoom : pauseRoom)(room.id))}
            >
              {room.paused ? 'Reanudar' : 'Pausar'}
            </button>
            <button
              className={isMoving(room) ? 'plain danger stop' : 'plain danger stop calm'}
              title="Corta el turno ahora, descarta los que esperaban y frena la sala hasta que escribas"
              disabled={busy || room.status === 'stopped'}
              onClick={() => run(() => stopRoom(room.id))}
            >
              Detener
            </button>
            <button className="plain more" aria-label="Más acciones" title="Más acciones" popoverTarget={MENU_ID}>
              ⋯
            </button>
            <div ref={menuRef} id={MENU_ID} className="room-menu" popover="auto">
              <button className="narrow-only" aria-haspopup="dialog" title={mesaHelp} onClick={fromMenu(onMesa)}>
                {mesa}
              </button>
              <button className="tight-only" aria-haspopup="dialog" title={settingsHelp} onClick={fromMenu(() => setSettingsOpen(true))}>
                Ajustes
              </button>
              <button onClick={fromMenu(onSearch)}>
                Buscar en la sala <span className="keys" aria-hidden="true"><kbd>Ctrl</kbd> <kbd>F</kbd></span>
              </button>
              {onGoTo && (
                <button aria-haspopup="dialog" onClick={fromMenu(onGoTo)}>
                  Ir a una sala… <span className="keys" aria-hidden="true"><kbd>Ctrl</kbd> <kbd>K</kbd></span>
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
