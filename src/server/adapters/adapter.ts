import type { AdapterProblem, AdapterStatus } from '../../shared/types.ts';
import type { RequestError } from '../errors.ts';

export interface TurnRequest {
  sessionId: string | null;
  system: string;
  prompt: string;
  model: string | null;
  workdir: string;
  mcpUrl: string;
  token: string;
}

export interface TurnResult {
  ok: boolean;
  // El último mensaje que escribió el agente, si cerró el turno con él y no con una tool.
  finalText?: string;
  error?: string;
  sessionLost?: boolean;
  exitCode: number | null;
  usage?: Record<string, number | undefined>;
}

export type AdapterEvent =
  | { type: 'launched'; command: string }
  | { type: 'session'; sessionId: string }
  | { type: 'activity' }
  | { type: 'result'; result: TurnResult };

export type Unusable = Omit<AdapterProblem, 'problem'> & { problem: RequestError };
export type Detection = { ok: true; version: string } | Unusable;
export type AdapterState = Extract<AdapterStatus, { ok: true }> | Unusable;

export interface AgentAdapter {
  readonly id: string;
  readonly inactivityTimeoutMs: number;
  detect(): Promise<Detection>;
  // null: no se pudo saber.
  models?(): Promise<Record<string, string> | null>;
  loggedIn?(): Promise<boolean | null>;
  // Termina siempre con un 'result', después de que el proceso haya salido. Si signal se aborta, lo corta.
  run(request: TurnRequest, signal: AbortSignal): AsyncIterable<AdapterEvent>;
}
