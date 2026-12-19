import { useState, type ReactNode } from 'react';
import type { Room } from '../shared/types.ts';
import { Agents } from './Agents.tsx';
import { pauseRoom, resumeRoom, stopRoom } from './api.ts';
import { RoomSettings } from './RoomSettings.tsx';
import { useAction } from './useAction.ts';

interface RoomHeaderProps {
  room: Room;
  compact: boolean;
  sidebarButton: ReactNode;
  panelOpen: boolean;
  onTogglePanel: () => void;
}

export function RoomHeader({ room, compact, sidebarButton, panelOpen, onTogglePanel }: RoomHeaderProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { busy, problem, run } = useAction();
  const agents = room.participants.filter(({ adapter }) => adapter !== 'human');

  const title = (
    <div className="chat-title">
      <h1 title={room.name}>{room.name}</h1>
      <Agents room={room} agents={agents} />
      {problem && <p className="error" role="alert">{problem}</p>}
    </div>
  );
  if (compact) return <header className="chat-header compact">{title}</header>;

  return (
    <>
      <header className="chat-header">
        {sidebarButton}
        {title}
        <div className="chat-actions">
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
        <button
          className="plain panel-button"
          aria-expanded={panelOpen}
          aria-controls="room-panel"
          title="Mostrar u ocultar el panel (Ctrl+Alt+B)"
          onClick={onTogglePanel}
        >
          Panel
        </button>
      </header>
      {settingsOpen && <RoomSettings room={room} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
