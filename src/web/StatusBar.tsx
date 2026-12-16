import type { Room } from '../shared/types.ts';
import { Elapsed } from './Elapsed.tsx';

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

function describeQueue({ queue, participants }: Room): string | null {
  if (queue.length === 0) return null;
  const names = queue.map((id) => participants.find((participant) => participant.id === id)?.name ?? id);
  return `${names.length === 1 ? 'Sigue' : 'Siguen'} ${listFormat.format(names)}.`;
}

function describeBlind({ blind, turn, participants }: Room): string | null {
  if (!blind) return null;
  const failed = participants.filter(({ id }) => blind[id] === 'failed').map(({ name }) => name);
  const open = turn || Object.values(blind).includes('pending');
  if (open || failed.length === 0) return 'Ronda a ciegas.';
  return `Ronda a ciegas: falta la respuesta de ${listFormat.format(failed)}. Reintentá el turno, o escribí algo para cerrarla.`;
}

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
  const blind = describeBlind(room);
  if (!turn && !wait && !blind) return null;
  return (
    <div className="status-bar">
      <span role="status">{[blind, turn && `${name} está pensando.`, wait, describeQueue(room)].filter(Boolean).join(' ')}</span>
      {turn && <Elapsed since={turn.startedAt} />}
    </div>
  );
}
