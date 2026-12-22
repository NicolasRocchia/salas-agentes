import { MAX_MESSAGES_PER_ROUND, type Room, type RoomRules, type StepTool, type TurnStep } from '../shared/types.ts';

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
  const { roundMessages, rules } = room;
  const full = `Ronda llena: ${roundMessages === 1 ? 'va' : 'van'} ${roundMessages} de ${rules.maxAgentMessagesPerRound} mensajes.`;
  return `${full} ${names.length === 1 ? 'Sigue' : 'Siguen'} ${listFormat.format(names)}. Si escribís algo, empieza otra ronda.`;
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
  if (paused && status === 'limit') return 'En pausa, con la ronda llena. Para que los agentes sigan, reanudá la sala y después escribí algo, o subí o quitá el tope.';
  if (paused && status === 'stopped') return 'En pausa. Para que los agentes sigan, reanudá la sala y después escribí algo.';
  if (paused) return 'En pausa. Podés escribir: los agentes responden cuando la reanudes.';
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

export type HeldAction =
  | { kind: 'resume' }
  // Cuántos mensajes más entran en esta ronda, y cómo quedan las reglas de la sala.
  | { kind: 'more'; count: number; rules: Pick<RoomRules, 'maxAgentMessagesPerRound'> }
  | { kind: 'unlimited'; rules: Pick<RoomRules, 'unlimited'> };

// Lo que destraba la sala sin escribir. Subir el tope sirve solo si alguien quedó esperando: si no, no arranca nada.
export function heldActions({ turn, paused, status, queue, rules, roundMessages }: Room): HeldAction[] {
  if (turn) return [];
  if (paused) return [{ kind: 'resume' }];
  if (status !== 'limit' || queue.length === 0 || rules.unlimited) return [];
  const count = Math.min(rules.maxAgentMessagesPerRound, MAX_MESSAGES_PER_ROUND - roundMessages);
  return [
    ...(count > 0 ? [{ kind: 'more' as const, count, rules: { maxAgentMessagesPerRound: roundMessages + count } }] : []),
    { kind: 'unlimited', rules: { unlimited: true } },
  ];
}

const MAX_TARGET_CHARS = 60;
const short = (text: string) => (text.length > MAX_TARGET_CHARS ? `${text.slice(0, MAX_TARGET_CHARS - 1)}…` : text);

// En pasado: la herramienta ya terminó, y lo que el agente hace ahora es pensar con eso.
const STEPS: Record<StepTool, (target: string | null) => { did: string; target?: string }> = {
  send: () => ({ did: 'publicó su respuesta' }),
  pass: () => ({ did: 'pasó' }),
  mesa_propose: () => ({ did: 'propuso un texto para la mesa' }),
  ask_done: () => ({ did: 'cerró un pedido' }),
  read: () => ({ did: 'releyó la charla' }),
  attachment_get: () => ({ did: 'miró una imagen' }),
  doc_read: (section) => (section ? { did: 'leyó del documento la sección', target: section } : { did: 'leyó el documento' }),
  doc_patch: (section) => (section ? { did: 'editó en el documento la sección', target: section } : { did: 'editó el documento' }),
  repo_list: (folder) => (folder ? { did: 'listó', target: folder } : { did: 'listó los archivos del repo' }),
  repo_search: (query) => ({ did: 'buscó en el repo', target: `«${query ?? ''}»` }),
  repo_read: (path) => ({ did: 'leyó', target: path ?? '' }),
  repo_changes: (path) => (path ? { did: 'revisó los cambios de', target: path } : { did: 'revisó los cambios pendientes' }),
  repo_run_result: () => ({ did: 'leyó el resultado de una corrida' }),
  repo_run: () => ({ did: 'pidió correr un comando' }),
  repo_commit: () => ({ did: 'propuso un commit' }),
  repo_edit: (path) => ({ did: 'editó', target: path ?? '' }),
  repo_create: (path) => ({ did: 'creó', target: path ?? '' }),
  repo_delete: (path) => ({ did: 'borró', target: path ?? '' }),
};

export function describeStep({ tool, target }: TurnStep): { did: string; target: string | null } | null {
  if (!Object.hasOwn(STEPS, tool)) return null;
  const step = STEPS[tool](target);
  return { did: step.did, target: step.target ? short(step.target) : null };
}
