import type { Room } from '../shared/types.ts';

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
  if (names.length === 0) return 'Escribí algo para que los agentes sigan.';
  return `${names.length === 1 ? 'Sigue' : 'Siguen'} ${listFormat.format(names)} si en Ajustes quitás el tope o lo subís a más de ${room.roundMessages}. Si escribís algo, empieza otra ronda.`;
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
  if (paused && status === 'limit') return 'Para que los agentes sigan, reanudá la sala y después escribí algo, o subí o quitá el tope en Ajustes.';
  if (paused && status === 'stopped') return 'Para que los agentes sigan, reanudá la sala y después escribí algo.';
  if (paused) return 'Podés escribir: los agentes responden cuando reanudes la sala.';
  if (turn) return null;
  if (status === 'limit') return describeLimit(room);
  if (status === 'stopped') return 'Escribí algo para que los agentes sigan.';
  return null;
}

function describeCount({ turn, roundMessages, rules }: Room): string | null {
  if (!turn || roundMessages === 0) return null;
  const single = roundMessages === 1;
  if (!rules.unlimited) return `${single ? 'Va' : 'Van'} ${roundMessages} de ${rules.maxAgentMessagesPerRound} mensajes.`;
  return single ? 'Va 1 mensaje, sin tope.' : `Van ${roundMessages} mensajes, sin tope.`;
}

export function describeStatus(room: Room): string | null {
  const blind = describeBlind(room);
  const wait = describeWait(room);
  if (!room.turn && !wait && !blind) return null;
  return [blind, wait, describeQueue(room), describeCount(room)].filter(Boolean).join(' ');
}

export function describeActivity({ turn, run, participants }: Room): string | null {
  const name = participants.find(({ id }) => id === turn?.agentId)?.name;
  if (name) return `${name} está pensando`;
  return run?.state === 'running' ? 'Corriendo un comando' : null;
}
