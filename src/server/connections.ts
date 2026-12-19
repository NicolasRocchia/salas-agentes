import { execFile, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, parse } from 'node:path';
import { ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import { findClaude } from './adapters/claude-code.ts';
import { TOKEN_VARIABLE, type Program } from './adapters/cli-process.ts';
import { findCodex } from './adapters/codex.ts';
import {
  CLAUDE_CONNECTION,
  CODEX_CONNECTION,
  readClaudeConfig,
  readCodexGet,
  type CliOutput,
  type Wanted,
} from './adapters/connection.ts';
import { locate } from './adapters/find-program.ts';
import { RequestError } from './errors.ts';
import type { ProgramConnection } from '../shared/connections.ts';

const READ_TIMEOUT_MS = 10_000;
const CLOSE_WAIT_MS = 10_000;
const MAX_OUTPUT = 1024 * 1024;

export interface ConnectionsIO {
  findProgram: (adapter: AdapterId) => Promise<Program | null>;
  run: (program: Program, args: string[], use: { adapter: AdapterId; writes: boolean }) => Promise<CliOutput>;
  claudeConfig: () => Promise<string | null>;
}

// En Windows, \\carpeta es absoluta pero toma la unidad de la carpeta actual.
const isFullPath = (path: string) =>
  isAbsolute(path) && (process.platform !== 'win32' || /^([a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(parse(path).root));

// Una carpeta de configuración relativa apuntaría a un archivo al leer y a otro al ejecutar el programa.
function requireFullConfigPath(adapter: AdapterId): void {
  const name = adapter === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR';
  const value = process.env[name];
  if (value && !isFullPath(value)) throw new Error(`${name} no es una ruta completa`);
}

// Desde una carpeta propia y vacía: en la de un proyecto, su configuración taparía a la del usuario.
export function nativeConnectionsIO(workdir: string): ConnectionsIO {
  return {
    findProgram: (adapter) => locate(adapter === 'claude-code' ? findClaude : findCodex),
    run: async ({ command, prefix }, args, { adapter, writes }) => {
      requireFullConfigPath(adapter);
      mkdirSync(workdir, { recursive: true });
      const { [TOKEN_VARIABLE]: _token, ...env } = process.env;
      const options = { cwd: workdir, env, windowsHide: true };
      return new Promise((resolve, reject) => {
        // Una escritura no se corta ni por tiempo ni por salida: podría dejar la configuración del programa a medias.
        if (writes) {
          spawn(command, [...prefix, ...args], { ...options, stdio: 'ignore' })
            .once('error', reject)
            .once('close', (exitCode) => resolve({ exitCode, stdout: '', stderr: '' }));
          return;
        }
        const limits = { timeout: READ_TIMEOUT_MS, maxBuffer: MAX_OUTPUT, encoding: 'utf8' as const };
        execFile(command, [...prefix, ...args], { ...options, ...limits }, (error, stdout, stderr) => {
          const code = (error as { code?: unknown } | null)?.code;
          resolve({ exitCode: error === null ? 0 : typeof code === 'number' ? code : null, stdout, stderr });
        }).stdin?.end();
      });
    },
    claudeConfig: async () => {
      requireFullConfigPath('claude-code');
      try {
        return await readFile(join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json'), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
  };
}

interface Queued {
  action: string;
  turn: Promise<ProgramConnection>;
}

export class Connections {
  readonly #wanted: Wanted;
  readonly #io: ConnectionsIO;
  readonly #last = new Map<AdapterId, Queued>();
  readonly #lastWrite = new Map<AdapterId, Queued>();
  readonly #writing = new Set<Promise<unknown>>();
  #closing = false;

  constructor(wanted: Wanted, io: ConnectionsIO) {
    this.#wanted = wanted;
    this.#io = io;
  }

  read(adapter: AdapterId): Promise<ProgramConnection> {
    return this.#once(adapter, 'read', () => this.#read(adapter));
  }

  connect(adapter: AdapterId, seen?: string): Promise<ProgramConnection> {
    return this.#once(adapter, `connect:${seen ?? ''}`, async () => {
      const { label } = ADAPTERS[adapter];
      const before = await this.#read(adapter);
      if (before.state === 'same' || before.state === 'outdated') return before;
      if (before.state === 'missing-program') throw new RequestError(409, `Falta instalar ${label} en esta PC.`);
      if (before.state === 'unreadable') throw new RequestError(409, `No pude revisar la configuración de ${label}. No se cambió nada.`);
      if (before.state === 'different') {
        if (adapter !== 'codex') throw new RequestError(409, `${label} ya tiene otra conexión con ese nombre. Salas no la reemplaza.`);
        if (seen !== before.seen) throw new RequestError(409, 'La conexión cambió mientras mirabas esto. Revisala de nuevo.');
      }
      return this.#write(adapter, (adapter === 'codex' ? CODEX_CONNECTION : CLAUDE_CONNECTION).add(this.#wanted), 'same');
    });
  }

  update(adapter: AdapterId): Promise<ProgramConnection> {
    return this.#once(adapter, 'update', async () => {
      const { label } = ADAPTERS[adapter];
      const program = await this.#io.findProgram(adapter);
      if (!program) throw new RequestError(409, `Falta instalar ${label} en esta PC.`);
      const before = await this.#read(adapter);
      if (before.state === 'same') return before;
      if (before.state !== 'outdated') throw new RequestError(409, `La conexión de ${label} cambió mientras mirabas esto. No se cambió nada.`);
      return this.#track(() => this.#replacePrevious(adapter, program));
    });
  }

  remove(adapter: AdapterId): Promise<ProgramConnection> {
    return this.#once(adapter, 'remove', async () => {
      const { label } = ADAPTERS[adapter];
      const before = await this.#read(adapter);
      if (before.state === 'absent') return before;
      if (before.state !== 'same' && before.state !== 'outdated') throw new RequestError(409, `La conexión de ${label} no es la que escribe Salas. No se quitó nada.`);
      return this.#write(adapter, (adapter === 'codex' ? CODEX_CONNECTION : CLAUDE_CONNECTION).remove(this.#wanted), 'absent');
    });
  }

  // Windows termina los programas que lanzó la app cuando esta sale: una escritura en curso quedaría a medias.
  async close(limitMs = CLOSE_WAIT_MS): Promise<void> {
    this.#closing = true;
    const limit = new AbortController();
    await Promise.race([Promise.allSettled(this.#writing), delay(limitMs, undefined, { signal: limit.signal }).catch(() => {})]);
    limit.abort();
  }

  // El resultado sale de volver a leer, no de cómo terminó el programa.
  async #write(adapter: AdapterId, args: string[], expected: 'same' | 'absent'): Promise<ProgramConnection> {
    const program = await this.#io.findProgram(adapter);
    if (!program) throw new RequestError(409, `Falta instalar ${ADAPTERS[adapter].label} en esta PC.`);
    await this.#track(() => this.#run(adapter, program, args));
    const after = await this.#read(adapter);
    if (after.state !== expected) throw new RequestError(409, `${ADAPTERS[adapter].label} no aplicó el cambio.`);
    return after;
  }

  async #run(adapter: AdapterId, program: Program, args: string[]): Promise<void> {
    await this.#io.run(program, args, { adapter, writes: true }).catch(() => undefined);
  }

  async #track<T>(task: () => Promise<T>): Promise<T> {
    if (this.#closing) throw new RequestError(409, 'Salas se está cerrando. No se cambió nada.');
    const writing = task();
    this.#writing.add(writing);
    try {
      return await writing;
    } finally {
      this.#writing.delete(writing);
    }
  }

  // Claude Code no deja modificar una entrada: hay que quitarla y agregarla. Solo se repone sobre una ausencia confirmada.
  async #replacePrevious(adapter: AdapterId, program: Program): Promise<ProgramConnection> {
    await this.#run(adapter, program, CLAUDE_CONNECTION.remove(this.#wanted));
    let now = await this.#read(adapter);
    for (const add of [CLAUDE_CONNECTION.add, CLAUDE_CONNECTION.addPrevious]) {
      if (now.state !== 'absent') break;
      await this.#run(adapter, program, add(this.#wanted));
      now = await this.#read(adapter);
    }
    if (now.state === 'same') return now;
    const { label } = ADAPTERS[adapter];
    if (now.state === 'outdated') throw new RequestError(409, `${label} no aplicó el cambio. La conexión quedó como estaba.`);
    if (now.state === 'absent') throw new RequestError(409, `${label} quedó sin la conexión a Salas. Tocá Conectar para agregarla.`);
    if (now.state === 'different') throw new RequestError(409, `La conexión de ${label} cambió en el medio. Salas no tocó la nueva: revisala.`);
    throw new RequestError(409, `No pude volver a revisar la configuración de ${label}. Puede haber quedado sin la conexión a Salas.`);
  }

  async #read(adapter: AdapterId): Promise<ProgramConnection> {
    const program = await this.#io.findProgram(adapter);
    if (!program) return { state: 'missing-program' };
    try {
      if (adapter === 'claude-code') return readClaudeConfig(await this.#io.claudeConfig(), this.#wanted);
      return readCodexGet(await this.#io.run(program, CODEX_CONNECTION.get(this.#wanted), { adapter, writes: false }), this.#wanted);
    } catch {
      return { state: 'unreadable' };
    }
  }

  // Una lectura se comparte solo si es lo último encolado; un cambio, mientras no haya otro distinto detrás.
  #once(adapter: AdapterId, action: string, task: () => Promise<ProgramConnection>): Promise<ProgramConnection> {
    const last = this.#last.get(adapter);
    const shared = action === 'read' ? last : this.#lastWrite.get(adapter);
    if (shared?.action === action) return shared.turn;
    const turn = (last?.turn ?? Promise.resolve()).then(task, task);
    const queued = { action, turn };
    const queues = action === 'read' ? [this.#last] : [this.#last, this.#lastWrite];
    for (const queue of queues) queue.set(adapter, queued);
    const done = () => {
      for (const queue of queues) if (queue.get(adapter) === queued) queue.delete(adapter);
    };
    turn.then(done, done);
    return turn;
  }
}
