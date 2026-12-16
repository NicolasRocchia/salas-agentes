import type { AdapterEvent, AgentAdapter, TurnRequest, TurnResult } from './adapter.ts';
import {
  cleanResult,
  CliProcess,
  isAtLeast,
  readVersion,
  TOKEN_VARIABLE,
  type Message,
  type Program,
} from './cli-process.ts';

const MIN_VERSION = '2.1.259';
const NEEDS_LOGIN = /not logged in|\/login|OAuth|authenticat/i;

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
  readonly inactivityTimeoutMs = 5 * 60 * 1000;
  readonly #program: Program;

  constructor(program: Program = { command: 'claude', prefix: [] }) {
    this.#program = program;
  }

  async detect(): ReturnType<AgentAdapter['detect']> {
    let output: string;
    try {
      output = await readVersion(this.#program);
    } catch {
      return { ok: false, problem: 'No encontré Claude Code. Instalalo y comprobá que "claude" funcione en una terminal.' };
    }
    const version = /^(\d+\.\d+\.\d+)/.exec(output)?.[1];
    if (version && isAtLeast(version, MIN_VERSION)) return { ok: true, version };
    return {
      ok: false,
      problem: `Hace falta Claude Code ${MIN_VERSION} o posterior y encontré "${output.slice(0, 60)}". Corré "claude update".`,
    };
  }

  async *run(request: TurnRequest, signal: AbortSignal): AsyncGenerator<AdapterEvent> {
    const args = buildArguments(request);
    const cli = new CliProcess(this.#program, args, request, signal);
    let final: Message | undefined;
    try {
      const content = { type: 'user', message: { role: 'user', content: request.prompt } };
      cli.stdin.write(`${JSON.stringify(content)}\n`);
      yield { type: 'launched', command: ['claude', ...args].join(' ') };

      for await (const message of cli.messages()) {
        if (message?.type === 'system' && message.subtype === 'init') {
          yield { type: 'session', sessionId: message.session_id };
        } else if (message?.type === 'result') {
          final = message;
          cli.expectExit();
        }
        yield { type: 'activity' };
      }
      yield { type: 'result', result: cleanResult(readResult(final, await cli.exit()), request.token) };
    } finally {
      cli.dispose();
    }
  }
}

function readResult(final: Message | undefined, exit: Awaited<ReturnType<CliProcess['exit']>>): TurnResult {
  const { exitCode, stderr, failedToStart } = exit;
  if (failedToStart) {
    return { ok: false, error: 'No pude iniciar Claude Code. Comprobá que "claude" funcione en una terminal.', exitCode };
  }
  if (!final) {
    const reason = stderr || `código de salida ${exitCode}`;
    return { ok: false, error: `Claude Code terminó sin dar un resultado: ${reason}`, exitCode };
  }
  const base = {
    exitCode,
    ...(typeof final.total_cost_usd === 'number' && { usage: { sessionCostUsd: final.total_cost_usd } }),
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
