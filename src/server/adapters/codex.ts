import { execFile } from 'node:child_process';
import { existsSync, globSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { isModelName } from '../../shared/adapters.ts';
import { wholeWithin } from '../../shared/formats.ts';
import { forAgents } from '../agentText.ts';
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

const MIN_VERSION = '0.153.4';
const NEEDS_LOGIN = /not logged in|codex login|401|unauthorized|authenticat|sign in/i;
const PROGRAM = 'Codex CLI';
const SHORT_NAME = 'Codex';
const notFound = () => refusal(409, 'program_not_found', { program: PROGRAM, command: 'codex' });

// code_mode_host queda activo a propósito: sin él, los modelos no pueden llamar a las tools de la sala.
const DISABLED_FEATURES = [
  'shell_tool',
  'unified_exec',
  'apps',
  'plugins',
  'remote_plugin',
  'multi_agent',
  'image_generation',
  'browser_use',
  'browser_use_external',
  'computer_use',
  'in_app_browser',
  'hooks',
  'goals',
  'view_image',
  'sleep_tool',
  'tool_suggest',
  'skill_search',
  'memories',
  'workspace_dependencies',
];

// El .cmd y el script de npm abren una consola visible cuando la app no tiene una: se usa el programa nativo.
function findNativeCodex(script: string): string | null {
  try {
    const manifest = createRequire(script).resolve(`@openai/codex-win32-${process.arch}/package.json`);
    const root = dirname(manifest);
    const [executable] = globSync('vendor/**/codex.exe', { cwd: root });
    return executable ? join(root, executable) : null;
  } catch {
    return null;
  }
}

export function findCodex(dirs: Iterable<string> = programDirs()): Program | null {
  const file = process.platform === 'win32' ? 'codex.exe' : 'codex';
  for (const dir of dirs) {
    const executable = join(dir, file);
    if (existsSync(executable)) return { command: executable, prefix: [] };
    if (process.platform !== 'win32') continue;
    const script = join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    const native = existsSync(script) ? findNativeCodex(script) : null;
    if (native) return { command: native, prefix: [] };
  }
  return null;
}

const MODELS_TIMEOUT_MS = 10_000;
const MAX_CATALOG_BYTES = 10_000_000;

// El comando es de depuración y puede cambiar: ante cualquier duda se usa la lista fija.
export function parseModels(output: string): Record<string, string> | null {
  try {
    const catalog = JSON.parse(output);
    const entries: unknown = Array.isArray(catalog) ? catalog : catalog?.models;
    if (!Array.isArray(entries)) return null;
    const visible = entries.filter(
      (entry) => entry?.visibility === 'list' && typeof entry.slug === 'string' && isModelName(entry.slug),
    );
    const models = visible.map(({ slug, display_name: label }) => [slug, typeof label === 'string' && label ? label : slug]);
    return models.length > 0 ? Object.fromEntries(models) : null;
  } catch {
    return null;
  }
}

function buildArguments(request: TurnRequest): string[] {
  const settings: Record<string, string | number | boolean> = {
    sandbox_mode: 'read-only',
    approval_policy: 'never',
    web_search: 'disabled',
    project_doc_max_bytes: 0,
    'agents.enabled': false,
    'agents.max_depth': 0,
    // Apagar skill_search no saca del prompt el catálogo de skills de la PC. Un "$nombre" en un mensaje todavía inyecta esa skill.
    'skills.include_instructions': false,
    'skills.bundled.enabled': false,
    'mcp_servers.salas.url': request.mcpUrl,
    'mcp_servers.salas.bearer_token_env_var': TOKEN_VARIABLE,
    'mcp_servers.salas.required': true,
    'mcp_servers.salas.default_tools_approval_mode': 'approve',
    // Codex lee siempre el AGENTS.md global: no hay opción para apagarlo.
    developer_instructions: `${request.system}\n${forAgents().turn.agentsFile}`,
    model_reasoning_effort: 'medium',
    ...Object.fromEntries(DISABLED_FEATURES.map((feature) => [`features.${feature}`, false])),
  };
  return [
    'exec',
    ...(request.sessionId ? ['resume'] : []),
    '--json',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    ...Object.entries(settings).flatMap(([key, value]) => ['-c', `${key}=${JSON.stringify(value)}`]),
    ...(request.model ? ['-m', request.model] : []),
    ...(request.sessionId ? [request.sessionId] : []),
    '-',
  ];
}

export class CodexAdapter implements AgentAdapter {
  readonly id = 'codex';
  // Codex no emite nada mientras escribe: una respuesta larga pasa minutos en silencio.
  readonly inactivityTimeoutMs = 15 * 60 * 1000;
  readonly #find: (dirs: Iterable<string>) => Program | null;

  constructor(find: (dirs: Iterable<string>) => Program | null = findCodex) {
    this.#find = find;
  }

  async models(): Promise<Record<string, string> | null> {
    const program = await locate(this.#find);
    if (!program) return null;
    try {
      const { stdout } = await promisify(execFile)(program.command, [...program.prefix, 'debug', 'models'], {
        timeout: MODELS_TIMEOUT_MS,
        maxBuffer: MAX_CATALOG_BYTES,
        windowsHide: true,
      });
      return parseModels(stdout);
    } catch {
      return null;
    }
  }

  async loggedIn(): Promise<boolean | null> {
    const program = await locate(this.#find);
    if (!program) return null;
    const { exitCode } = await askStatus(program, ['login', 'status']);
    return exitCode === 0 ? true : exitCode === 1 ? false : null;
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
    const version = /(\d+\.\d+\.\d+)/.exec(output)?.[1];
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
      problem: refusal(409, 'codex_outdated', { minimum: MIN_VERSION, version, path: program.command }),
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
    let completed: Message | undefined;
    let failure = '';
    let finalText = '';
    try {
      cli.stdin.end(request.prompt);
      yield { type: 'launched', command: ['codex', ...args].join(' ') };

      for await (const message of cli.messages()) {
        if (message?.type === 'thread.started') {
          yield { type: 'session', sessionId: message.thread_id };
        } else if (message?.type === 'turn.completed') {
          completed = message;
          cli.expectExit();
        } else if (message?.type === 'turn.failed' || message?.type === 'error') {
          failure = message.error?.message ?? message.message ?? failure;
        } else if (message?.item?.type === 'agent_message') {
          finalText = message.item.text ?? '';
        } else if (message?.item?.type === 'mcp_tool_call') {
          // Lo que escribió antes de usar una tool es un comentario de paso, no el cierre.
          finalText = '';
        }
        yield { type: 'activity' };
      }
      const result = readResult(completed, failure, finalText, await cli.exit());
      yield { type: 'result', result: cleanResult(result, request.token) };
    } finally {
      cli.dispose();
    }
  }
}

function readResult(
  completed: Message | undefined,
  failure: string,
  finalText: string,
  { exitCode, stderr, startProblem }: Awaited<ReturnType<CliProcess['exit']>>,
): TurnResult {
  const told = record().program;
  if (startProblem) return { ok: false, error: sentences(told.notStarted({ program: SHORT_NAME }), startProblem), exitCode };
  if (completed) {
    const { input_tokens, cached_input_tokens, output_tokens } = completed.usage ?? {};
    return { ok: true, finalText, exitCode, usage: { input_tokens, cached_input_tokens, output_tokens } };
  }
  const said = describeFailure(failure) || stderr;
  const explained = said
    ? told.failed({ program: SHORT_NAME, said: String(said) })
    : told.failedCode({ program: SHORT_NAME, code: String(exitCode) });
  return {
    ok: false,
    error: NEEDS_LOGIN.test(said) ? told.codexLoggedOut : explained,
    sessionLost: /no rollout found/i.test(said),
    exitCode,
  };
}

function describeFailure(failure: string): string {
  try {
    return JSON.parse(failure).error?.message ?? failure;
  } catch {
    return failure;
  }
}
