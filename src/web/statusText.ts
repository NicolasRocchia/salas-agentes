import { texts, type Texts } from '../shared/texts/index.ts';
import type { NotList, Part, Phrase } from '../shared/texts/write.ts';
import { MAX_MESSAGES_PER_ROUND, type Room, type RoomRules, type StepTool, type TurnStep } from '../shared/types.ts';

function queueNames({ queue, participants }: Room): string[] {
  return queue.map((id) => participants.find((participant) => participant.id === id)?.name ?? id);
}

function describeQueue(room: Room): string | null {
  const names = queueNames(room);
  if (names.length === 0 || room.status === 'limit') return null;
  return texts().status.next({ count: names.length, names });
}

function describeLimit(room: Room): string {
  const { status } = texts();
  const names = queueNames(room);
  if (names.length === 0) return status.writeToContinue;
  const { roundMessages, rules } = room;
  const full = status.roundFull({ count: roundMessages, max: rules.maxAgentMessagesPerRound });
  return [full, status.next({ count: names.length, names }), status.newRoundHint].join(' ');
}

function describeBlind({ blind, turn, participants }: Room): string | null {
  if (!blind) return null;
  const failed = participants.filter(({ id }) => blind[id] === 'failed').map(({ name }) => name);
  const open = turn || Object.values(blind).includes('pending');
  if (open || failed.length === 0) {
    const t = texts().status;
    const answered = participants.filter(({ id }) => blind[id] === 'answered').map(({ name }) => name);
    return answered.length > 0 ? `${t.blind} ${t.blindAnswered({ count: answered.length, names: answered })}` : t.blind;
  }
  return texts().status.blindMissing({ count: failed.length, names: failed });
}

function describeWait(room: Room): string | null {
  const { paused, status, turn } = room;
  const t = texts().status;
  if (paused && turn) return t.pauseAfterTurn;
  if (paused && status === 'limit') return t.pausedFull;
  if (paused && status === 'stopped') return t.pausedStopped;
  if (paused) return t.paused;
  if (turn) return null;
  if (status === 'limit') return describeLimit(room);
  if (status === 'stopped') return t.writeToContinue;
  return null;
}

function describeCount({ turn, roundMessages, rules }: Room): string | null {
  if (!turn || roundMessages === 0) return null;
  const { status } = texts();
  if (rules.unlimited) return status.countUnlimited({ count: roundMessages });
  return status.count({ count: roundMessages, max: rules.maxAgentMessagesPerRound });
}

export function describeStatus(room: Room): string | null {
  const blind = describeBlind(room);
  const wait = describeWait(room);
  if (!room.turn && !wait && !blind) return null;
  return [blind, wait, describeQueue(room), describeCount(room)].filter(Boolean).join(' ');
}

export function describeActivity({ turn, run, participants }: Room): string | null {
  const name = participants.find(({ id }) => id === turn?.agentId)?.name;
  if (name) return texts().status.thinking({ name });
  return run?.state === 'running' ? texts().status.runningCommand : null;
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

type Did = string | { write: Phrase<'{target}'>; target: string | null };

const STEPS: Record<StepTool, (t: Texts['steps'], target: string | null) => Did> = {
  send: (t) => t.send,
  pass: (t) => t.pass,
  mesa_propose: (t) => t.mesaPropose,
  ask_done: (t) => t.askDone,
  read: (t) => t.read,
  attachment_get: (t) => t.attachmentGet,
  doc_read: (t, section) => (section ? { write: t.docReadSection, target: section } : t.docRead),
  doc_patch: (t, section) => (section ? { write: t.docPatchSection, target: section } : t.docPatch),
  repo_list: (t, folder) => (folder ? { write: t.repoListFolder, target: folder } : t.repoList),
  repo_search: (t, query) => ({ write: t.repoSearch, target: t.repoSearchQuery({ query: query ?? '' }) }),
  repo_read: (t, path) => ({ write: t.repoRead, target: path }),
  repo_changes: (t, path) => (path ? { write: t.repoChangesOf, target: path } : t.repoChanges),
  repo_run_result: (t) => t.repoRunResult,
  repo_run: (t) => t.repoRun,
  repo_commit: (t) => t.repoCommit,
  repo_ready: (t) => t.repoReady,
  repo_edit: (t, path) => ({ write: t.repoEdit, target: path }),
  repo_create: (t, path) => ({ write: t.repoCreate, target: path }),
  repo_delete: (t, path) => ({ write: t.repoDelete, target: path }),
};

export function describeStep<Slot extends NotList>({ tool, target }: TurnStep, mark: (target: string) => Slot): Part<Slot>[] | null {
  if (!Object.hasOwn(STEPS, tool)) return null;
  const did = STEPS[tool](texts().steps, target);
  if (typeof did === 'string') return [{ key: 'text', part: did }];
  return did.target ? did.write.parts({ target: mark(short(did.target)) }) : null;
}
