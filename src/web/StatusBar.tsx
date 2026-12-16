import type { Room } from '../shared/types.ts';
import { Elapsed } from './Elapsed.tsx';

function describeWait({ paused, status, turn }: Room): string | null {
  if (paused && turn) return 'La pausa empieza cuando termine este turno.';
  if (paused && status === 'limit') return 'Sala en pausa. Además se llegó al tope: después de reanudar, escribí algo para que sigan.';
  if (paused && status === 'stopped') return 'Sala en pausa y detenida: después de reanudar, escribí algo para que sigan.';
  if (paused) return 'Sala en pausa. Podés escribir: los agentes responden cuando la reanudes.';
  if (turn) return null;
  if (status === 'limit') return 'Los agentes llegaron al tope de la ronda. Escribí algo para que sigan.';
  if (status === 'stopped') return 'Sala detenida. Escribí algo para que sigan.';
  return null;
}

export function StatusBar({ room }: { room: Room }) {
  const { turn, participants } = room;
  const name = participants.find((participant) => participant.id === turn?.agentId)?.name;
  const wait = describeWait(room);
  if (!turn && !wait) return null;
  return (
    <div className="status-bar">
      <span role="status">{[turn && `${name} está pensando.`, wait].filter(Boolean).join(' ')}</span>
      {turn && <Elapsed since={turn.startedAt} />}
    </div>
  );
}
