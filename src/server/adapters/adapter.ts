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
  error?: string;
  sessionLost?: boolean;
  exitCode: number | null;
  sessionCostUsd?: number;
}

export type AdapterEvent =
  | { type: 'launched'; command: string }
  | { type: 'session'; sessionId: string }
  | { type: 'activity' }
  | { type: 'result'; result: TurnResult };

export interface AgentAdapter {
  readonly id: string;
  detect(): Promise<{ ok: true; version: string } | { ok: false; problem: string }>;
  // Termina siempre con un 'result', después de que el proceso haya salido. Si signal se aborta, lo corta.
  run(request: TurnRequest, signal: AbortSignal): AsyncIterable<AdapterEvent>;
}
