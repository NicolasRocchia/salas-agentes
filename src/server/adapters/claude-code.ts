import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { wholeWithin } from '../../shared/formats.ts';
import { refusal } from '../errors.ts';
import { record, sentences } from '../recordText.ts';
import type { AdapterEvent, AgentAdapter, Detection, TurnRequest, TurnResult } from './adapter.ts';
import {
  askStatus,
  cleanResult,
  CliProcess,
  isAtLeast,
  readVersion,
  TOKEN_VARIABLE,
  type Message,
  type Program,
} from './cli-process.ts';
import { locate, programDirs } from './find-program.ts';

const MIN_VERSION = '2.1.259';
const PROGRAM = 'Claude Code';
const notFound = () => refusal(409, 'program_not_found', { program: PROGRAM, command: 'claude' });
const NEEDS_LOGIN = /not logged in|\/login|OAuth|authenticat/i;

export function findClaude(dirs: Iterable<string> = programDirs()): Program | null {
  const file = process.platform === 'win32' ? 'claude.exe' : 'claude';
  for (const dir of dirs) {
    // npm deja en su carpeta solo un .cmd: el programa está adentro del paquete.
    const paths = [join(dir, file), join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', file)];
    const command = paths.find(existsSync);
    if (command) return { command, prefix: [] };
  }
  return null;
}

// La respuesta trae también el correo y la organización: se lee solo loggedIn, y nada se guarda ni se registra.
export function parseLogin(output: string): boolean | null {
  try {
    const { loggedIn } = JSON.parse(output);
    return typeof loggedIn === 'boolean' ? loggedIn : null;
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
  readonly inactivityTimeoutMs = 5 * 60 * 1000;
  readonly #find: (dirs: Iterable<string>) => Program | null;

  constructor(find: (dirs: Iterable<string>) => Program | null = findClaude) {
    this.#find = find;
  }

  async loggedIn(): Promise<boolean | null> {
    const program = await locate(this.#find);
    return program && parseLogin((await askStatus(program, ['auth', 'status'])).stdout);
  }

  async detect(): Promise<Detection> {
    const program = await locate(this.#find);
    if (!program) return { ok: false, reason: 'missing', problem: notFound() };
    let output: string;
    try {
      output = await readVersion(program);
    } catch {
      return { ok: false, reason: 'broken', problem: refusal(409, 'program_no_version', { program: PROGRAM, path: program.command }) };
    }
    const version = /^(\d+\.\d+\.\d+)/.exec(output)?.[1];
    if (!version) {
      return {
        ok: false,
        reason: 'broken',
        problem: refusal(409, 'program_version_unreadable', { program: PROGRAM, path: program.command, output: wholeWithin(output, 60) }),
      };
    }
    if (isAtLeast(version, MIN_VERSION)) return { ok: true, version };
    return {
      ok: false,
      reason: 'outdated',
      problem: refusal(409, 'claude_code_outdated', { minimum: MIN_VERSION, version, path: program.command }),
    };
  }

  async *run(request: TurnRequest, signal: AbortSignal): AsyncGenerator<AdapterEvent> {
    const program = await locate(this.#find);
    if (!program) {
      yield { type: 'result', result: { ok: false, error: notFound().message, exitCode: null } };
      return;
    }
    const args = buildArguments(request);
    const cli = new CliProcess(program, args, request, signal);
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
  const { exitCode, stderr, startProblem } = exit;
  const told = record().program;
  if (startProblem) return { ok: false, error: sentences(told.notStarted({ program: PROGRAM }), startProblem), exitCode };
  if (!final) {
    const error = stderr
      ? told.noResult({ program: PROGRAM, said: stderr })
      : told.noResultCode({ program: PROGRAM, code: String(exitCode) });
    return { ok: false, error, exitCode };
  }
  const base = {
    exitCode,
    ...(typeof final.total_cost_usd === 'number' && { usage: { sessionCostUsd: final.total_cost_usd } }),
  };
  if (!final.is_error && final.subtype === 'success') return { ok: true, finalText: String(final.result ?? ''), ...base };

  const detail = final.errors?.join(' ') || final.result || final.subtype;
  return {
    ok: false,
    error: NEEDS_LOGIN.test(detail) ? told.claudeLoggedOut : told.failed({ program: PROGRAM, said: String(detail) }),
    sessionLost: /No conversation found/i.test(detail),
    ...base,
  };
}
