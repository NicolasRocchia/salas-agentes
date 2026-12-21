import { useState, type ReactNode } from 'react';
import type { Room } from '../shared/types.ts';
import { Agents } from './Agents.tsx';
import { pauseRoom, resumeRoom, stopRoom } from './api.ts';
import { isLinked } from './metasala.ts';
import { RoomSettings } from './RoomSettings.tsx';
import { useAction } from './useAction.ts';

interface RoomHeaderProps {
  room: Room;
  compact: boolean;
  sidebarButton: ReactNode;
  panelButton: ReactNode;
  onMesa: () => void;
}

export function RoomHeader({ room, compact, sidebarButton, panelButton, onMesa }: RoomHeaderProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { busy, problem, run } = useAction();
  const agents = room.participants.filter(({ adapter }) => adapter !== 'human');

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
            <button className="plain" aria-haspopup="dialog" title="Une esta sala con las de otras personas, en una mesa compartida" onClick={onMesa}>
              {isLinked(room) ? 'Mesa' : 'Conectar con otras salas'}
            </button>
            <button
              className="plain"
              aria-haspopup="dialog"
              title="Repo, reglas y avisos de esta sala"
              onClick={() => setSettingsOpen(true)}
            >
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
              className="plain danger"
              title="Corta el turno ahora, descarta los que esperaban y frena la sala hasta que escribas"
              disabled={busy || room.status === 'stopped'}
              onClick={() => run(() => stopRoom(room.id))}
            >
              Detener
            </button>
          </div>
        )}
        {!compact && panelButton}
      </header>
      {!compact && settingsOpen && <RoomSettings room={room} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
