import type { RecordNotice } from './recordNotice.ts';
import type { Problem } from './texts/errors/kinds.ts';

export type RoomStatus = 'idle' | 'running' | 'limit' | 'stopped';

export const MAX_MESSAGES_PER_ROUND = 30;
export const MAX_MESSAGE_CHARS = 100_000;
export const MAX_ROLE_CHARS = 500;
export const MAX_COMMAND_CHARS = 300;
export const MAX_COMMIT_CHARS = 2000;

// missing: no apareció. outdated: se leyó la versión y es anterior a la mínima. broken: no respondió o no se entendió.
export interface AdapterProblem {
  ok: false;
  reason: 'missing' | 'outdated' | 'broken';
  problem: Problem;
}

export type AdapterStatus =
  | { ok: true; version: string; models: Record<string, string> | null; loggedIn: boolean | null }
  | AdapterProblem;

export interface RoomRules {
  responders: 'mentioned' | 'all';
  maxAgentMessagesPerRound: number;
  unlimited: boolean;
  // Lo que baja de la mesa y da la palabra vuelve a abrir lugar en la ronda, aunque estuviera llena.
  metasalaLiftsLimit: boolean;
}

export interface MetasalaStatus {
  role: 'host' | 'member';
  connected: boolean;
  problem: Problem | null;
  // Solo para quien la creó: si las otras salas ya pueden llegar.
  outlet: { ready: boolean; problem: Problem | null } | null;
  // Solo para quien la creó: las salas que invitó y siguen pudiendo entrar.
  voices: { id: string; name: string; joined: boolean }[];
}

export type Via = 'window' | 'other' | 'unknown';

export type EventType =
  | 'message'
  | 'join'
  | 'leave'
  | 'turn_start'
  | 'turn_end'
  | 'pause'
  | 'resume'
  | 'stop'
  | 'retry'
  | 'mute'
  | 'unmute'
  | 'rules'
  | 'repo'
  | 'repo_edit'
  | 'repo_apply'
  | 'repo_discard'
  | 'repo_ready'
  | 'commit_request'
  | 'raise'
  | 'raise_request'
  | 'raise_decline'
  | 'repo_commit'
  | 'run_request'
  | 'run_reject'
  | 'run_start'
  | 'run_end'
  | 'role'
  | 'notice'
  | 'ask_done'
  | 'doc_patch'
  | 'error';

export interface ExternalPresence {
  waiting: boolean;
  lastContactAt: string | null;
}

export interface Participant {
  id: string;
  name: string;
  adapter: string;
  model: string | null;
  color: string | null;
  muted: boolean;
  role: string | null;
  presence?: ExternalPresence;
  readsRepo?: boolean;
  repoAllowed?: boolean;
  guest?: true;
  convenes?: true;
}

export type Person = Pick<Participant, 'id' | 'name' | 'adapter' | 'guest'>;

export type BlindState = 'pending' | 'thinking' | 'answered' | 'failed' | 'skipped';

export const STEP_TOOLS = [
  'send',
  'pass',
  'mesa_propose',
  'ask_done',
  'read',
  'attachment_get',
  'doc_read',
  'doc_patch',
  'repo_list',
  'repo_search',
  'repo_read',
  'repo_changes',
  'repo_run_result',
  'repo_run',
  'repo_commit',
  'repo_ready',
  'repo_edit',
  'repo_create',
  'repo_delete',
] as const;
export type StepTool = (typeof STEP_TOOLS)[number];

// La última herramienta que el agente usó bien en su turno. target es el archivo, la carpeta o el texto buscado.
export interface TurnStep {
  tool: StepTool;
  target: string | null;
}

export interface ActiveTurn {
  id: string;
  agentId: string;
  startedAt: string;
  // Vive en memoria y viaja con la sala: no es un evento del registro.
  step?: TurnStep;
}

export type RunState =
  | 'pending'
  | 'running'
  | 'passed'
  | 'failed'
  | 'timeout'
  | 'broken'
  | 'cut'
  | 'lost'
  | 'rejected'
  | 'withdrawn';

export interface Run {
  id: string;
  repo: string | null;
  command: string;
  state: RunState;
  requestedBy: string;
  requesterName: string;
  reason: string | null;
  repoVersion: number;
  exitCode: number | null;
  startedAt: string | null;
}

export interface CommitProposal {
  message: string;
  by: string;
}

// Lo que dijo quien edita sobre los cambios pendientes. changed: los dio por listos y después cambiaron.
export interface ChangesMark {
  state: 'ready' | 'preparing' | 'changed';
  by: string;
  note: string | null;
  // Cuándo lo dijo. Si no están listos, la última vez que los tocó.
  at: string;
}

export interface Ask {
  seq: number;
  agentId: string;
  text: string;
  at: string;
}

export interface RaiseRequest {
  seq: number;
  agentId: string;
  text: string;
  at: string;
}

export interface FirstRoom {
  room: Room;
  agentName: string;
}

export const ALERT_LEVELS = ['all', 'needed', 'never'] as const;
export type AlertLevel = (typeof ALERT_LEVELS)[number];

export interface Room {
  id: string;
  name: string;
  status: RoomStatus;
  paused: boolean;
  rules: RoomRules;
  roundMessages: number;
  participants: Participant[];
  // Incluye a los que salieron.
  colors: Record<string, string | null>;
  turn: ActiveTurn | null;
  blind: Record<string, BlindState> | null;
  queue: string[];
  repo: string | null;
  absentReaders: string[];
  editor: string | null;
  commands: string[];
  run: Run | null;
  proposal: CommitProposal | null;
  changesMark: ChangesMark | null;
  asks: Ask[];
  // Desde qué evento la sala está en su mesa actual. Lo de una mesa anterior queda en el registro, pero no es parte de esta.
  linkedSince: number | null;
  spokesperson: string | null;
  raises: RaiseRequest[];
  repoVersion: number;
  pendingChanges: number;
  documentVersion: number;
  lastMessageSeq: number;
  lastMentionSeq: number;
  createdAt: string;
  // La guarda esta PC, pero no es una sala más de la lista: cada sala privada la ve a través de su participante.
  metasala?: true;
  archived?: true;
}

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface Attachment {
  id: string;
  mime: ImageMime;
  bytes: number;
}

export interface RoomEvent {
  seq: number;
  roomId: string;
  type: EventType;
  author: string;
  authorName: string;
  body: string | null;
  mentions: string[];
  attachments: Attachment[];
  document: { version: number; section: string | null } | null;
  turn: { id: string; agentId: string } | null;
  blind: boolean;
  // El agente lo escribió como cierre de su turno, sin mandarlo con send: lo publicó la app.
  unsent: boolean;
  repoFiles: string[];
  repoChanged: string[];
  called: string[];
  ask: string | null;
  via: Via | null;
  readsRepo: boolean;
  // Bajó de la mesa: voice es la sala que lo dijo. Si es el eco de algo que mandó esta sala, echoOf es ese raise.
  metasala: { voice: string; own: boolean; echoOf: number | null } | null;
  // Quien lo mandó dice que lo escribió la persona de su sala. La app solo lo comprueba en el eco de lo propio.
  direct: boolean;
  // Lo que esta sala manda a la mesa: request es la propuesta aprobada, o null si lo escribió la persona.
  // edited: la persona cambió el texto de la propuesta antes de mandarla.
  raise: { request: number | null; edited: boolean } | null;
  // Lo que dice un aviso de la app, aparte de su texto. Falta en lo guardado antes de que existiera y en lo que esta versión no reconoce.
  notice?: RecordNotice;
  createdAt: string;
}

export interface DocumentVersion {
  version: number;
  section: string | null;
  reason: string;
  author: string;
  authorName: string;
  createdAt: string;
}

export interface DocumentSection {
  title: string | null;
  author: string;
  authorName: string;
  version: number;
  changedAt: string;
}

export type DocumentFile =
  | { state: 'synced' | 'outdated' }
  | { state: 'changed'; fingerprint: string; content: string; problem: null }
  | { state: 'changed'; fingerprint: string; content: null; problem: Problem };

export interface DocumentView {
  version: number;
  content: string;
  last: DocumentVersion | null;
  previousContent: string;
  sections: DocumentSection[];
  path: string;
  file: DocumentFile;
  backups: DocumentBackup[];
}

export interface DocumentBackup {
  name: string;
  bytes: number;
  modifiedAt: string;
}

export type ChangeKind = 'created' | 'modified' | 'deleted';

export interface PendingChange {
  path: string;
  kind: ChangeKind;
  before: string;
  after: string;
  authors: string[];
  reason: string;
  sensitive: boolean;
  conflict: Problem | null;
  // Lo que hay en HEAD, si el archivo ya tenía cambios sin commitear: el commit se lleva también esos.
  committed: string | null;
}

export interface PendingChanges {
  token: string;
  // El commit contra el que se compararon los archivos, o null si no se pudo leer el repo con Git.
  head: string | null;
  files: PendingChange[];
}

export type ClientMessage = { type: 'subscribe'; roomId: string; since: number };

export type ServerMessage =
  | { type: 'room'; room: Room }
  | { type: 'events'; roomId: string; events: RoomEvent[] }
  | { type: 'error'; message: string };
