export type RoomStatus = 'idle' | 'running' | 'limit' | 'stopped';

export const MAX_MESSAGES_PER_ROUND = 30;
export const MAX_ROLE_CHARS = 500;

export interface RoomRules {
  responders: 'mentioned' | 'all';
  maxAgentMessagesPerRound: number;
}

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
  | 'role'
  | 'notice'
  | 'doc_patch'
  | 'error';

export interface Participant {
  id: string;
  name: string;
  adapter: string;
  model: string | null;
  color: string | null;
  muted: boolean;
  role: string | null;
}

export interface ActiveTurn {
  id: string;
  agentId: string;
  startedAt: string;
}

export type RepoMode = 'read' | 'edit';

export interface Room {
  id: string;
  name: string;
  status: RoomStatus;
  paused: boolean;
  rules: RoomRules;
  roundMessages: number;
  participants: Participant[];
  turn: ActiveTurn | null;
  queue: string[];
  repo: string | null;
  repoMode: RepoMode;
  repoVersion: number;
  pendingChanges: number;
  documentVersion: number;
  createdAt: string;
}

export interface RoomEvent {
  seq: number;
  roomId: string;
  type: EventType;
  author: string;
  authorName: string;
  authorColor: string | null;
  body: string | null;
  mentions: string[];
  document: { version: number; section: string | null } | null;
  turn: { id: string; agentId: string } | null;
  repoFiles: string[];
  repoChanged: string[];
  createdAt: string;
}

export interface DocumentVersion {
  version: number;
  section: string | null;
  reason: string;
  authorName: string;
  authorColor: string | null;
  createdAt: string;
}

export interface DocumentSection {
  title: string | null;
  authorName: string;
  authorColor: string | null;
  version: number;
  changedAt: string;
}

export type DocumentFile =
  | { state: 'synced' | 'outdated' }
  | { state: 'changed'; fingerprint: string; content: string | null; problem: string | null };

export interface DocumentView {
  version: number;
  content: string;
  last: DocumentVersion | null;
  previousContent: string;
  sections: DocumentSection[];
  path: string;
  file: DocumentFile;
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
  conflict: string | null;
}

export interface PendingChanges {
  token: string;
  files: PendingChange[];
}

export type ClientMessage = { type: 'subscribe'; roomId: string; since: number };

export type ServerMessage =
  | { type: 'room'; room: Room }
  | { type: 'events'; roomId: string; events: RoomEvent[] }
  | { type: 'error'; message: string };
