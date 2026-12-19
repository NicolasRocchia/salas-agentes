import { useState, type ReactNode } from 'react';
import type { Room } from '../shared/types.ts';
import { pauseRoom, resumeRoom, stopRoom } from './api.ts';
import { RoomSettings } from './RoomSettings.tsx';
import { useAction } from './useAction.ts';

interface RoomHeaderProps {
  room: Room;
  sidebarButton: ReactNode;
  panelOpen: boolean;
  onTogglePanel: () => void;
}

export function RoomHeader({ room, sidebarButton, panelOpen, onTogglePanel }: RoomHeaderProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { busy, problem, run } = useAction();
  const { responders, maxAgentMessagesPerRound, unlimited } = room.rules;

  return (
    <>
      <header className="chat-header">
        {sidebarButton}
        <div className="chat-title">
          <h1 title={room.name}>{room.name}</h1>
          <p className="muted chat-meta">
            Mensajes de agentes: {room.roundMessages} {unlimited ? '· sin tope' : `de ${maxAgentMessagesPerRound}`} ·{' '}
            {responders === 'all' ? 'responden todos' : 'responde solo el mencionado'}
          </p>
          {problem && <p className="error" role="alert">{problem}</p>}
        </div>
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
            title="Corta el turno ahora y descarta los turnos que esperaban"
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
