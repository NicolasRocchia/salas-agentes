import type { ProgramConnection } from '../shared/connections.ts';
import type { AdapterId } from '../shared/adapters.ts';
import type { InvitationStatus, InvitationTicket } from '../shared/invitations.ts';
import { texts, type Texts } from '../shared/texts/index.ts';
import type { AdapterStatus, AlertLevel, Attachment, DocumentBackup, DocumentVersion, DocumentView, FirstRoom, MetasalaStatus, PendingChanges, Room, RoomEvent, RoomRules } from '../shared/types.ts';
import { describeProblem, isProblem, type Received } from './problems.ts';

export class Failure extends Error {
  readonly status: number;
  readonly problem: Received | null;

  constructor(status: number, problem: Received | null) {
    super(problem?.message ?? texts().problems.status({ status }));
    this.status = status;
    this.problem = problem;
  }
}

export class Refusal extends Failure {}

// El estado decide solo: el cuerpo puede faltar, estar cortado o no ser de Salas.
async function failed(response: Response): Promise<Failure> {
  const body: unknown = await response.json().catch(() => null);
  return new (response.status < 500 ? Refusal : Failure)(response.status, isProblem(body) ? body : null);
}

// fetch rechaza con un TypeError cuando no hubo respuesta, y la lectura del cuerpo, cuando se corta. Se anota acá, donde se pide, y no por el tipo: un TypeError de cualquier otro lado es un error del programa.
const unanswered = new WeakMap<object, { changes: boolean }>();

async function answered<T>(sent: Promise<T>, changes: boolean): Promise<T> {
  try {
    return await sent;
  } catch (error) {
    if (error instanceof TypeError) unanswered.set(error, { changes });
    throw error;
  }
}

export const wentUnanswered = (error: unknown) => error instanceof Error && unanswered.has(error);

export function tell(t: Texts, error: unknown): string {
  if (error instanceof Failure) return error.problem ? describeProblem(t.errors, error.problem) : t.problems.status({ status: error.status });
  if (!(error instanceof Error)) return String(error);
  const lost = unanswered.get(error);
  return lost ? (lost.changes ? t.problems.changeUnanswered : t.problems.unanswered) : error.message;
}

async function request<T>(
  url: string,
  body?: object,
  method = 'POST',
  { signal, changes = body !== undefined }: { signal?: AbortSignal; changes?: boolean } = {},
): Promise<T> {
  const response = await answered(
    fetch(
      url,
      body && {
        method,
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    ),
    changes,
  );
  if (!response.ok) throw await failed(response);
  return answered(response.json() as Promise<T>, changes);
}

const documentUrl = (roomId: string) => `/api/rooms/${roomId}/document`;

export const fetchDocument = (roomId: string) => request<DocumentView>(documentUrl(roomId));

export const fetchVersions = (roomId: string, before?: number) =>
  request<{ versions: DocumentVersion[]; hasMore: boolean }>(
    `${documentUrl(roomId)}/versions${before ? `?before=${before}` : ''}`,
  );

export const fetchComparison = (roomId: string, version: number) =>
  request<{ content: string; previousContent: string }>(`${documentUrl(roomId)}/versions/${version}`);

export const saveDocument = (roomId: string, body: { content: string; baseVersion: number }) =>
  request<DocumentView>(documentUrl(roomId), body, 'PUT');

export const restoreVersion = (roomId: string, body: { version: number; baseVersion: number }) =>
  request<DocumentView>(`${documentUrl(roomId)}/restore`, body);

export const importFile = (roomId: string, body: { fingerprint: string; baseVersion: number }) =>
  request<DocumentView>(`${documentUrl(roomId)}/file/import`, body);

export const discardFile = (roomId: string, fingerprint: string) =>
  request<DocumentView>(`${documentUrl(roomId)}/file/discard`, { fingerprint });

export const deleteBackups = (roomId: string, backups: DocumentBackup[]) =>
  request<DocumentView>(`${documentUrl(roomId)}/backups/delete`, { backups });

export const fetchRooms = () => request<Room[]>('/api/rooms');

export const fetchMe = () => request<{ name: string }>('/api/me');

export const renameMe = (name: string) => request<{ name: string }>('/api/me', { name }, 'PUT');

export const fetchUpdate = () => request<{ latest: string | null }>('/api/update');

export const createRoom = (name: string) => request<Room>('/api/rooms', { name });

export const renameRoom = (roomId: string, name: string) => request<Room>(`/api/rooms/${roomId}/name`, { name }, 'PUT');

// cuts: la persona ya vio que hay algo en curso y aceptó cortarlo.
export const archiveRoom = (roomId: string, cuts: boolean) => request<Room>(`/api/rooms/${roomId}/archive`, { cuts });

export const restoreRoom = (roomId: string) => request<Room>(`/api/rooms/${roomId}/restore`, {});

export const createFirstRoom = (attempt: { clientId: string; name: string; adapter: AdapterId }) =>
  request<FirstRoom>('/api/first-room', attempt, 'POST', { signal: AbortSignal.timeout(45_000) });

export interface ChatOptions {
  canLaunch: boolean;
  canConnect: boolean;
  mcpUrl: string | null;
}

export const fetchConnection = (adapter: AdapterId) => request<ProgramConnection>(`/api/connections/${adapter}`);

export const changeConnection = (adapter: AdapterId, action: 'connect' | 'update' | 'remove', seen?: string) =>
  request<ProgramConnection>(`/api/connections/${adapter}`, { action, ...(seen && { seen }) });

export const fetchAlertLevel = (roomId: string) => request<{ level: AlertLevel | null }>(`/api/rooms/${roomId}/alerts`);

export const setAlertLevel = (roomId: string, level: AlertLevel) =>
  request<{ level: AlertLevel }>(`/api/rooms/${roomId}/alerts`, { level }, 'PUT');

export const fetchChatOptions = () => request<ChatOptions>('/api/chats/options');

export const openLocalChat = (roomId: string, adapter: AdapterId, clientId: string, invitation: string, launchId: string) =>
  request<{ requested: true }>(`/api/rooms/${roomId}/chats`, { adapter, clientId, invitation, launchId });

export const createInvitation = (roomId: string, clientId: string) =>
  request<InvitationTicket>(`/api/rooms/${roomId}/invitations`, { clientId });

export const fetchInvitation = (roomId: string, clientId: string) =>
  request<InvitationStatus>(`/api/rooms/${roomId}/invitations/${clientId}`);

export const fetchAdapters = () => request<Record<AdapterId, AdapterStatus>>('/api/adapters');

export const fetchAdapterStates = () => request<Record<AdapterId, AdapterStatus>>('/api/adapters?sin_modelos');

export const addAgent = (roomId: string, agent: { name: string; adapter: AdapterId; model: string | null }) =>
  request<Room>(`/api/rooms/${roomId}/agents`, agent);

export const setReadsRepo = (roomId: string, agentId: string, readsRepo: boolean) =>
  request<Room>(`/api/rooms/${roomId}/agents/${agentId}`, { readsRepo }, 'PATCH');

export const stopRoom = (roomId: string) => request<Room>(`/api/rooms/${roomId}/stop`, {});

export const pauseRoom = (roomId: string) => request<Room>(`/api/rooms/${roomId}/pause`, {});

export const resumeRoom = (roomId: string) => request<Room>(`/api/rooms/${roomId}/resume`, {});

export const raiseToMetasala = (roomId: string, raise: { body: string; clientId: string } | { request: number; body?: string; clientId: string }) =>
  request<RoomEvent>(`/api/rooms/${roomId}/raises`, raise);

type Linked = { status: MetasalaStatus | null };
const metasalaUrl = (roomId: string) => `/api/rooms/${roomId}/metasala`;

export const fetchMetasala = (roomId: string) => request<Linked>(metasalaUrl(roomId));

export const createMetasala = (roomId: string) => request<Linked>(metasalaUrl(roomId), {});

export const joinMetasala = (roomId: string, code: string) => request<Linked>(`${metasalaUrl(roomId)}/join`, { code });

export const inviteToMetasala = (roomId: string, invited: { name: string } | { voiceId: string }) =>
  request<{ code: string; name: string }>(`${metasalaUrl(roomId)}/invitations`, invited);

export const removeFromMetasala = (roomId: string, voiceId: string) =>
  request<{ status: MetasalaStatus }>(`${metasalaUrl(roomId)}/voices/${voiceId}`, {}, 'DELETE');

export const leaveMetasala = (roomId: string) => request<Linked>(metasalaUrl(roomId), {}, 'DELETE');

export const declineRaise = (roomId: string, seq: number) =>
  request<Room>(`/api/rooms/${roomId}/raises/${seq}`, {}, 'DELETE');

export const setSpokesperson = (roomId: string, agentId: string | null) =>
  request<Room>(`/api/rooms/${roomId}/spokesperson`, { agentId }, 'PUT');

export const closeAsks = (roomId: string, seqs: number[]) => request<Room>(`/api/rooms/${roomId}/asks/done`, { seqs });

export const cutTurn = (roomId: string, turnId: string) =>
  request<Room>(`/api/rooms/${roomId}/turns/${turnId}/cut`, {});

export const retryTurn = (roomId: string, turnId: string) =>
  request<Room>(`/api/rooms/${roomId}/turns/${turnId}/retry`, {});

export const setMuted = (roomId: string, agentId: string, muted: boolean) =>
  request<Room>(`/api/rooms/${roomId}/agents/${agentId}`, { muted }, 'PATCH');

export const setRole = (roomId: string, agentId: string, role: string | null) =>
  request<Room>(`/api/rooms/${roomId}/agents/${agentId}`, { role }, 'PATCH');

export const removeAgent = (roomId: string, agentId: string) =>
  request<Room>(`/api/rooms/${roomId}/agents/${agentId}`, {}, 'DELETE');

export const setRules = (roomId: string, rules: Partial<RoomRules>) =>
  request<Room>(`/api/rooms/${roomId}/rules`, rules, 'PATCH');

export const setRepo = (roomId: string, path: string | null) =>
  request<Room>(`/api/rooms/${roomId}/repo`, { path }, 'PUT');

export const setEditor = (roomId: string, agentId: string | null) =>
  request<Room>(`/api/rooms/${roomId}/repo/editor`, { agentId }, 'PUT');

const runsUrl = (roomId: string) => `/api/rooms/${roomId}/runs`;

export const startRun = (roomId: string, command: string, token: string) =>
  request<Room>(runsUrl(roomId), { command, token });

export const approveRun = (roomId: string, runId: string, token: string) =>
  request<Room>(`${runsUrl(roomId)}/${runId}/approve`, { token });

export const answerRun = (roomId: string, runId: string, answer: 'reject' | 'cut') =>
  request<Room>(`${runsUrl(roomId)}/${runId}/${answer}`, {});

export const fetchRunOutput = (roomId: string, runId: string) =>
  request<{ output: string }>(`${runsUrl(roomId)}/${runId}/output`);

const changesUrl = (roomId: string) => `/api/rooms/${roomId}/changes`;

export const fetchChanges = (roomId: string) => request<PendingChanges>(changesUrl(roomId));

export const applyChanges = (roomId: string, token: string) =>
  request<PendingChanges>(`${changesUrl(roomId)}/apply`, { token });

export const commitChanges = (roomId: string, token: string, message: string, head: string) =>
  request<PendingChanges>(`${changesUrl(roomId)}/commit`, { token, message, head });

export const discardChanges = (roomId: string, token: string, path?: string) =>
  request<PendingChanges>(`${changesUrl(roomId)}/discard`, { token, path });

export const pickFolder = () => request<{ path: string | null }>('/api/pick-folder', {}, 'POST', { changes: false });

export const postMessage = (
  roomId: string,
  message: { body: string; clientId: string; blind: boolean; attachments: string[] },
) => request<RoomEvent>(`/api/rooms/${roomId}/messages`, message);

export const attachmentUrl = (roomId: string, id: string) => `/api/rooms/${roomId}/attachments/${id}`;

export async function uploadImage(roomId: string, file: Blob, signal: AbortSignal): Promise<Attachment> {
  const response = await answered(
    fetch(`/api/rooms/${roomId}/attachments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
      signal,
    }),
    true,
  );
  if (!response.ok) throw await failed(response);
  return answered(response.json() as Promise<Attachment>, true);
}
