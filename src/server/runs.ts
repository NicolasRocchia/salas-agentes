import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isUnambiguous } from '../shared/unambiguous.ts';
import { MAX_COMMAND_CHARS, type Room, type Run, type RunState } from '../shared/types.ts';
import { awakeTimer } from './awake-timer.ts';
import type { Changes, Entry } from './changes.ts';
import { runCommand } from './command.ts';
import { HUMAN_ID, SYSTEM_ID } from './db.ts';
import { RequestError } from './errors.ts';
import { requireNotBlind, requireOpen, SELECT_RUN, type Rooms, type RepoAccess } from './rooms.ts';
import { copyRepo } from './workspace.ts';

const TIMEOUT_MS = 10 * 60_000;

const MAX_RECENT = 3;

type Cut = 'cut' | 'lost' | 'timeout';

interface Active {
  id: string;
  roomId: string;
  roomName: string;
  root: string;
  command: string;
  entries: Map<string, Entry>;
  abort: AbortController;
  done: Promise<void>;
}

interface Ending {
  state: RunState;
  exitCode: number | null;
  output: string;
}

interface RunsOptions {
  db: DatabaseSync;
  rooms: Rooms;
  changes: Changes;
  dir: string;
  timeoutMs?: number;
}

const durationFormat = new Intl.NumberFormat('es-AR', { style: 'unit', unit: 'second', unitDisplay: 'long', maximumFractionDigits: 0 });
const minutesFormat = new Intl.NumberFormat('es-AR', { style: 'unit', unit: 'minute', unitDisplay: 'long', maximumFractionDigits: 1 });

export const NEWS_FOR_EDITOR = new Set<RunState>(['passed', 'failed', 'timeout', 'broken']);

export class Runs {
  readonly #db: DatabaseSync;
  readonly #rooms: Rooms;
  readonly #changes: Changes;
  readonly #dir: string;
  readonly #timeoutMs: number;
  readonly #removals = new Set<Promise<void>>();
  #active: Active | null = null;
  #closing = false;

  constructor({ db, rooms, changes, dir, timeoutMs = TIMEOUT_MS }: RunsOptions) {
    this.#db = db;
    this.#rooms = rooms;
    this.#changes = changes;
    this.#dir = dir;
    this.#timeoutMs = timeoutMs;
  }

  recover(): void {
    const lost = this.#db
      .prepare(`SELECT id, room_id AS roomId, command FROM repo_runs WHERE state = 'running'`)
      .all() as { id: string; roomId: string; command: string }[];
    for (const { id, roomId, command } of lost) {
      this.#finish(id, roomId, { state: 'lost', exitCode: null, output: '' }, this.#describe(command, 'lost', null, 0));
    }
    this.#remove(this.#dir);
  }

  request(turn: RepoAccess, proposed: string, reason: string): void {
    const command = proposed.trim();
    this.#rooms.change(turn.roomId, (room) => {
      requireOpen(turn);
      requireNotBlind(turn);
      if (turn.answered || turn.passed) throw new RequestError(409, 'Ya terminaste este turno: no se pidió.');
      if (room.editor !== turn.agentId) throw new RequestError(409, 'Solo quien edita el repo puede pedir una corrida.');
      const outside = this.#rooms.outsideTextReason(room.id);
      if (outside) throw new RequestError(409, `${outside}: no se pidió.`);
      if (!command || command.length > MAX_COMMAND_CHARS || !isUnambiguous(command)) {
        throw new RequestError(409, `El comando tiene que ir en una sola línea, sin caracteres invisibles ni espacios especiales, y con hasta ${MAX_COMMAND_CHARS} caracteres.`);
      }
      if (room.run?.state === 'running') throw new RequestError(409, 'Ya hay una corrida en curso. Esperá su resultado.');
      this.#db.prepare(`UPDATE repo_runs SET state = 'withdrawn' WHERE room_id = ? AND state = 'pending'`).run(room.id);
      this.#insert(room, command, 'pending', turn.agentId, reason);
      return {
        type: 'run_request',
        author: turn.agentId,
        body: `${turn.agentName} pidió correr “${command}”: ${reason}`,
        details: { turnId: turn.id, command },
      };
    });
  }

  approve(roomId: string, runId: string, token: string): void {
    const room = this.#rooms.find(roomId);
    const run = this.#requirePending(room, runId);
    if (run.repoVersion !== room.repoVersion) {
      throw new RequestError(409, 'Los cambios ya no son los del pedido. Pedile al agente que lo haga de nuevo.');
    }
    this.#requireSeen(roomId, token);
    this.#launch(room, run.command, () => {
      this.#db
        .prepare(`UPDATE repo_runs SET state = 'running', started_at = ? WHERE id = ?`)
        .run(new Date().toISOString(), runId);
      return runId;
    });
  }

  reject(roomId: string, runId: string): void {
    this.#rooms.change(roomId, (room) => {
      const { command } = this.#requirePending(room, runId);
      this.#db.prepare(`UPDATE repo_runs SET state = 'rejected' WHERE id = ?`).run(runId);
      return { type: 'run_reject', author: HUMAN_ID, body: `Rechazaste correr “${command}”.` };
    });
  }

  startOwn(roomId: string, command: string, token: string): void {
    const room = this.#rooms.find(roomId);
    this.#requireSeen(roomId, token);
    if (!room.commands.includes(command)) throw new RequestError(409, 'Todavía no aceptaste ese comando para este repo.');
    if (room.run?.state === 'pending') throw new RequestError(409, 'Primero respondé el pedido de corrida del agente.');
    this.#launch(room, command, () => this.#insert(room, command, 'running', HUMAN_ID, null));
  }

  cut(roomId: string, runId?: string): void {
    const active = this.#active;
    if (active?.roomId === roomId && (runId === undefined || active.id === runId)) active.abort.abort('cut' satisfies Cut);
  }

  recent(roomId: string): Run[] {
    return this.#db
      .prepare(`${SELECT_RUN} ORDER BY r.rowid DESC LIMIT ?`)
      .all(roomId, MAX_RECENT) as unknown as Run[];
  }

  output(roomId: string, runId: string): string {
    const row = this.#db.prepare('SELECT output FROM repo_runs WHERE room_id = ? AND id = ?').get(roomId, runId);
    if (!row) throw new RequestError(404, 'Esa corrida no existe.');
    return row.output as string;
  }

  async close(): Promise<void> {
    this.#closing = true;
    this.#active?.abort.abort('lost' satisfies Cut);
    await this.#active?.done;
    await Promise.all(this.#removals);
  }

  #requireSeen(roomId: string, token: string): void {
    if (this.#changes.token(roomId) !== token) {
      throw new RequestError(409, 'Los cambios ya no son los que estabas viendo. Revisalos de nuevo.');
    }
  }

  #requirePending({ run }: Room, runId: string) {
    if (run?.id !== runId || run.state !== 'pending') throw new RequestError(409, 'Ese pedido ya no está vigente.');
    return run;
  }

  #insert({ id: roomId, repo, repoVersion }: Room, command: string, state: RunState, by: string, reason: string | null): string {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.#db
      .prepare(
        `INSERT INTO repo_runs (id, room_id, repo, command, state, requested_by, reason, repo_version, created_at, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, roomId, repo, command, state, by, reason, repoVersion, now, state === 'running' ? now : null);
    return id;
  }

  #launch(room: Room, command: string, save: () => string): void {
    if (this.#closing) throw new RequestError(409, 'La app se está cerrando.');
    this.#rooms.requireNoBlindRound(room.id);
    if (this.#active) throw new RequestError(409, `Ya hay una corrida en curso en la sala ${this.#active.roomName}.`);
    const active: Active = {
      id: '',
      roomId: room.id,
      roomName: room.name,
      root: room.repo!,
      command,
      entries: this.#changes.entries(room.id),
      abort: new AbortController(),
      done: Promise.resolve(),
    };
    this.#active = active;
    try {
      this.#rooms.change(room.id, () => {
        active.id = save();
        return { type: 'run_start', author: HUMAN_ID, body: `Empezó a correr “${command}”.` };
      });
    } catch (error) {
      this.#active = null;
      throw error;
    }
    active.done = this.#play(active);
  }

  async #play(active: Active): Promise<void> {
    const start = performance.now();
    const ending = await this.#execute(active);
    const seconds = (performance.now() - start) / 1000;
    this.#active = null;
    try {
      this.#finish(active.id, active.roomId, ending, this.#describe(active.command, ending.state, ending.exitCode, seconds));
    } catch (error) {
      console.error('No se pudo registrar el final de una corrida:', error);
    }
  }

  async #execute({ root, command, entries, abort }: Active): Promise<Ending> {
    let dir: string | undefined;
    const timer = awakeTimer(this.#timeoutMs, () => abort.abort('timeout' satisfies Cut));
    try {
      await Promise.all(this.#removals);
      await mkdir(this.#dir, { recursive: true });
      dir = await mkdtemp(join(this.#dir, 'c-'));
      const cwd = join(dir, 'repo');
      const tempDir = join(dir, 'tmp');
      await mkdir(tempDir);
      await copyRepo(root, entries, cwd, abort.signal);
      const result = await runCommand(command, { cwd, tempDir, signal: abort.signal });
      const output = [cwd, cwd.replaceAll('\\', '/')].reduce((text, path) => text.replaceAll(path, '.'), result.output);
      const ending = result.exitCode === 0 ? 'passed' : 'failed';
      const state = abort.signal.aborted ? (abort.signal.reason as Cut) : ending;
      return { state, exitCode: result.exitCode, output };
    } catch (error) {
      if (abort.signal.aborted) return { state: abort.signal.reason as Cut, exitCode: null, output: '' };
      console.error('No se pudo preparar una corrida:', error);
      return { state: 'broken', exitCode: null, output: (error as Error).message };
    } finally {
      timer.stop();
      if (dir) this.#remove(dir);
    }
  }

  #finish(id: string, roomId: string, { state, exitCode, output }: Ending, body: string): void {
    this.#rooms.change(roomId, ({ participants, editor }) => {
      this.#db
        .prepare('UPDATE repo_runs SET state = ?, exit_code = ?, output = ?, finished_at = ? WHERE id = ?')
        .run(state, exitCode, output, new Date().toISOString(), id);
      const { requested_by: requester } = this.#db.prepare('SELECT requested_by FROM repo_runs WHERE id = ?').get(id)!;
      const agent = participants.find((each) => each.id === requester);
      const tells = agent?.adapter === 'external' && agent.id === editor && !agent.muted && NEWS_FOR_EDITOR.has(state);
      return { type: 'run_end', author: SYSTEM_ID, body, ...(tells && { details: { called: [agent.id] } }) };
    });
  }

  #describe(command: string, state: RunState, exitCode: number | null, seconds: number): string {
    const duration = durationFormat.format(Math.max(1, seconds));
    if (state === 'passed') return `“${command}” terminó sin error en ${duration} (código 0).`;
    if (state === 'failed') return `“${command}” terminó con error en ${duration} (código ${exitCode}).`;
    if (state === 'timeout') return `Corté “${command}”: pasó ${minutesFormat.format(this.#timeoutMs / 60_000)} sin terminar.`;
    if (state === 'cut') return `Cortaste “${command}”.`;
    if (state === 'lost') return `“${command}” se interrumpió porque la app se cerró.`;
    return `No se pudo preparar la copia del repo para correr “${command}”.`;
  }

  // Lo que no se pueda borrar ahora se borra al reabrir la app.
  #remove(dir: string): void {
    const removal = rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      .catch((error) => console.error('No se pudo borrar una carpeta temporal:', error))
      .finally(() => this.#removals.delete(removal));
    this.#removals.add(removal);
  }
}
