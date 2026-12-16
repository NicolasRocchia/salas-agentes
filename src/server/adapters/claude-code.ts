import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { AdapterEvent, AgentAdapter, TurnRequest, TurnResult } from './adapter.ts';

const MIN_VERSION = [2, 1, 259] as const;
const DETECT_TIMEOUT_MS = 10_000;
const EXIT_GRACE_MS = 10_000;
const MAX_ERROR_CHARS = 500;
const NEEDS_LOGIN = /not logged in|\/login|OAuth|authenticat/i;
const TOKEN_VARIABLE = 'SALAS_TOKEN';

type Message = Record<string, any>;

function isSupported(version: string): boolean {
  const parts = version.split('.').map(Number);
  for (const [index, minimum] of MIN_VERSION.entries()) {
    if (parts[index] !== minimum) return parts[index]! > minimum;
  }
  return true;
}

function parseLine(line: string): Message | null {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function buildArguments(request: TurnRequest): string[] {
  const mcp = {
    mcpServers: {
      salas: {
        type: 'http',
        url: request.mcpUrl,
        headers: { Authorization: `Bearer \${${TOKEN_VARIABLE}}` },
      },
    },
  };
  return [
    '-p',
    ...['--input-format', 'stream-json'],
    ...['--output-format', 'stream-json'],
    '--verbose',
    // Sin los mensajes parciales, una respuesta larga parece inactividad.
    '--include-partial-messages',
    ...['--tools', ''],
    ...['--setting-sources', ''],
    '--strict-mcp-config',
    ...['--mcp-config', JSON.stringify(mcp)],
    ...['--allowedTools', 'mcp__salas'],
    ...['--permission-prompts', 'none'],
    ...['--system-prompt', request.system],
    ...(request.model ? ['--model', request.model] : []),
    ...(request.sessionId ? ['--resume', request.sessionId] : []),
  ];
}

export class ClaudeCodeAdapter implements AgentAdapter {
  readonly id = 'claude-code';
  readonly #command: string;
  readonly #prefix: string[];

  constructor(command = 'claude', prefix: string[] = []) {
    this.#command = command;
    this.#prefix = prefix;
  }

  async detect(): ReturnType<AgentAdapter['detect']> {
    let output: string;
    try {
      const args = [...this.#prefix, '--version'];
      const options = { timeout: DETECT_TIMEOUT_MS, windowsHide: true };
      output = (await promisify(execFile)(this.#command, args, options)).stdout;
    } catch {
      return { ok: false, problem: 'No encontré Claude Code. Instalalo y comprobá que "claude" funcione en una terminal.' };
    }
    const version = /^(\d+\.\d+\.\d+)/.exec(output.trim())?.[1];
    if (version && isSupported(version)) return { ok: true, version };
    return {
      ok: false,
      problem: `Hace falta Claude Code ${MIN_VERSION.join('.')} o posterior y encontré "${output.trim().slice(0, 60)}". Corré "claude update".`,
    };
  }

  async *run(request: TurnRequest, signal: AbortSignal): AsyncGenerator<AdapterEvent> {
    const args = buildArguments(request);
    const child = spawn(this.#command, [...this.#prefix, ...args], {
      cwd: request.workdir,
      env: { ...process.env, [TOKEN_VARIABLE]: request.token },
      windowsHide: true,
    });

    let spawnError: Error | undefined;
    let stderr = '';
    const closed = new Promise<number | null>((resolve) => child.once('close', resolve));
    child.on('error', (error) => (spawnError = error));
    child.stdin.on('error', () => {});
    child.stderr.on('data', (chunk) => (stderr = (stderr + chunk).slice(-MAX_ERROR_CHARS)));

    const kill = () => child.kill();
    signal.addEventListener('abort', kill);
    if (signal.aborted) kill();
    let graceTimer: NodeJS.Timeout | undefined;
    let final: Message | undefined;

    try {
      const lines = createInterface({ input: child.stdout });
      const content = { type: 'user', message: { role: 'user', content: request.prompt } };
      child.stdin.write(`${JSON.stringify(content)}\n`);
      yield { type: 'launched', command: [this.#command, ...args].join(' ') };

      for await (const line of lines) {
        const message = parseLine(line);
        if (message?.type === 'system' && message.subtype === 'init') {
          yield { type: 'session', sessionId: message.session_id };
        } else if (message?.type === 'result') {
          final = message;
          child.stdin.end();
          graceTimer ??= setTimeout(kill, EXIT_GRACE_MS);
        }
        yield { type: 'activity' };
      }

      const exitCode = await closed;
      const result = spawnError
        ? { ok: false, error: 'No pude iniciar Claude Code. Comprobá que "claude" funcione en una terminal.', exitCode }
        : readResult(final, stderr, exitCode);
      if (result.error) result.error = result.error.replaceAll(request.token, '•••').slice(0, MAX_ERROR_CHARS);
      yield { type: 'result', result };
    } finally {
      clearTimeout(graceTimer);
      signal.removeEventListener('abort', kill);
      kill();
    }
  }
}

function readResult(final: Message | undefined, stderr: string, exitCode: number | null): TurnResult {
  if (!final) {
    const reason = stderr.trim() || `código de salida ${exitCode}`;
    return { ok: false, error: `Claude Code terminó sin dar un resultado: ${reason}`, exitCode };
  }
  const base = {
    exitCode,
    ...(typeof final.total_cost_usd === 'number' && { sessionCostUsd: final.total_cost_usd }),
  };
  if (!final.is_error && final.subtype === 'success') return { ok: true, ...base };

  const detail = final.errors?.join(' ') || final.result || final.subtype;
  return {
    ok: false,
    error: NEEDS_LOGIN.test(detail)
      ? 'Claude Code no tiene la sesión iniciada: abrí una terminal, corré "claude" y usá /login.'
      : `Claude Code devolvió un error: ${detail}`,
    sessionLost: /No conversation found/i.test(detail),
    ...base,
  };
}
