import type { Room } from '../shared/types.ts';
import { Elapsed } from './Elapsed.tsx';

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

function queueNames({ queue, participants }: Room): string[] {
  return queue.map((id) => participants.find((participant) => participant.id === id)?.name ?? id);
}

function describeQueue(room: Room): string | null {
  const names = queueNames(room);
  if (names.length === 0 || room.status === 'limit') return null;
  return `${names.length === 1 ? 'Sigue' : 'Siguen'} ${listFormat.format(names)}.`;
}

function describeLimit(room: Room): string {
  const names = queueNames(room);
  if (names.length === 0) return 'Los agentes llegaron al tope de la ronda. Escribí algo para que sigan.';
  const waiting = `${names.length === 1 ? 'sigue' : 'siguen'} ${listFormat.format(names)}`;
  return `Los agentes llegaron al tope de la ronda. Si quitás el tope o lo subís a más de ${room.roundMessages}, ${waiting}. Si escribís algo, empieza otra ronda.`;
}
function describeBlind({ blind, turn, participants }: Room): string | null {
  if (!blind) return null;
  const failed = participants.filter(({ id }) => blind[id] === 'failed').map(({ name }) => name);
  const open = turn || Object.values(blind).includes('pending');
  if (open || failed.length === 0) return 'Ronda a ciegas.';
  return `Ronda a ciegas: falta la respuesta de ${listFormat.format(failed)}. Reintentá el turno, o escribí algo para cerrarla.`;
}

function describeWait(room: Room): string | null {
  const { paused, status, turn } = room;
  if (paused && turn) return 'La pausa empieza cuando termine este turno.';
  if (paused && status === 'limit') return 'Sala en pausa. Además se llegó al tope: después de reanudar, escribí algo o subí o quitá el tope para que sigan.';
  if (paused && status === 'stopped') return 'Sala en pausa y detenida: después de reanudar, escribí algo para que sigan.';
  if (paused) return 'Sala en pausa. Podés escribir: los agentes responden cuando la reanudes.';
  if (turn) return null;
  if (status === 'limit') return describeLimit(room);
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
    <div className={turn ? 'status-bar thinking' : 'status-bar'}>
      <span role="status">{[blind, turn && `${name} está pensando.`, wait, describeQueue(room)].filter(Boolean).join(' ')}</span>
      {turn && <Elapsed since={turn.startedAt} />}
    </div>
  );
}
