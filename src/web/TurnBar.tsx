import { useEffect, useState } from 'react';
import type { ActiveTurn, Room } from '../shared/types.ts';
import { stopTurn } from './api.ts';

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function TurnBar({ room, turn }: { room: Room; turn: ActiveTurn }) {
  const [now, setNow] = useState(Date.now);
  const [failed, setFailed] = useState(false);
  const name = room.participants.find((participant) => participant.id === turn.agentId)?.name;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const stop = async () => {
    setFailed(false);
    try {
      await stopTurn(room.id);
    } catch {
      setFailed(true);
    }
  };

  return (
    <div className="turn-bar">
      <span role="status">{name} está pensando</span>
      <span className="muted mono">{formatElapsed(now - Date.parse(turn.startedAt))}</span>
      {failed && <span className="error" role="alert">No se pudo detener. Probá de nuevo.</span>}
      <button className="secondary" onClick={stop}>Detener</button>
    </div>
  );
}
