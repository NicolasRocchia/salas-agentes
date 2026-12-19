import { passNote } from '../shared/passes.ts';
import { roundIsFull } from '../shared/recipients.ts';
import type { AdapterStatus, Participant, RoomEvent, RoomRules, Via } from '../shared/types.ts';
import type { AgentAdapter, TurnRequest, TurnResult } from './adapters/adapter.ts';
import { newToken } from './agents.ts';
import { awakeTimer } from './awake-timer.ts';
import type { Changes } from './changes.ts';
import { HUMAN_ID } from './db.ts';
import type { Documents } from './documents.ts';
import { RequestError } from './errors.ts';
import { buildPrompt, TURN_SYSTEM } from './prompt.ts';
import { NEWS_FOR_EDITOR } from './runs.ts';
import type { Rooms, Turn, TurnEnd } from './rooms.ts';
import type { Runs } from './runs.ts';

type CutReason = 'stopped' | 'skipped' | 'inactive' | 'closing' | 'repo' | 'removed';

interface ActiveTurn {
  turn: Turn;
  token: string;
  adapter: AgentAdapter;
  abort: AbortController;
  cut: CutReason | null;
  done: Promise<void>;
}

interface Attempt extends TurnResult {
  command: string | null;
}

interface ModeratorOptions {
  rooms: Rooms;
  documents: Documents;
  changes: Changes;
  runs: Runs;
  adapters: AgentAdapter[];
  mcpUrl: string;
}

const minutesFormat = new Intl.NumberFormat('es-AR', {
  style: 'unit',
  unit: 'minute',
  unitDisplay: 'long',
  maximumFractionDigits: 1,
});

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

function describeMuted(participants: Participant[]): string {
  const names = listFormat.format(participants.map(({ name }) => name));
  return participants.length === 1
    ? `${names} está en silencio: no va a responder.`
    : `${names} están en silencio: no van a responder.`;
}

export class Moderator {
  readonly #rooms: Rooms;
  readonly #documents: Documents;
  readonly #changes: Changes;
  readonly #runs: Runs;
  readonly #adapters: Map<string, AgentAdapter>;
  readonly #mcpUrl: string;
  readonly #active = new Map<string, ActiveTurn>();
  #unsubscribe = () => {};
  #closing = false;

  constructor({ rooms, documents, changes, runs, adapters, mcpUrl }: ModeratorOptions) {
    this.#rooms = rooms;
    this.#documents = documents;
    this.#changes = changes;
    this.#runs = runs;
    this.#adapters = new Map(adapters.map((adapter) => [adapter.id, adapter]));
    this.#mcpUrl = mcpUrl;
  }

  // Recién con el puerto tomado: otra copia de la app abierta puede tener turnos en marcha en la misma base.
  start(): void {
    this.#rooms.closeLostTurns();
    this.#rooms.closeLostBlindRounds();
    this.#documents.start();
    this.#changes.recover();
    this.#runs.recover();
    this.#unsubscribe = this.#rooms.subscribe((notice) => {
      if (notice.type !== 'event') return;
      if (notice.event.type === 'message') this.#receive(notice.event);
      else if (notice.event.type === 'retry') this.#retry(notice.event);
      else if (notice.event.type === 'run_end') this.#reportRun(notice.event.roomId);
      else if (notice.event.called.length > 0) this.#receive(notice.event);
    });
  }

  turnByToken(token: string): Turn | undefined {
    for (const active of this.#active.values()) {
      if (active.token === token && active.turn.open) return active.turn;
    }
    return undefined;
  }

  async describeAdapter(adapterId: string, withModels = true): Promise<AdapterStatus> {
    const adapter = this.#adapters.get(adapterId);
    if (!adapter) return { ok: false, reason: 'missing', problem: 'Ese tipo de agente no está disponible.' };
    const found = await adapter.detect();
    if (!found.ok) return found;
    const [models, loggedIn] = await Promise.all([
      withModels ? (adapter.models?.() ?? null) : null,
      adapter.loggedIn?.() ?? null,
    ]);
    return { ...found, models, loggedIn };
  }

  get closing(): boolean {
    return this.#closing;
  }

  async requireAvailable(adapterId: string): Promise<void> {
    const found = await this.#adapters.get(adapterId)?.detect();
    if (!found?.ok) throw new RequestError(409, found?.problem ?? 'Ese tipo de agente no está disponible.');
  }

  stop(roomId: string): void {
    this.#rooms.queue(roomId).clear();
    this.#rooms.cancelBlindRound(roomId);
    this.#rooms.stop(roomId);
    const active = this.#active.get(roomId);
    if (active?.turn.open) this.#cut(active, 'stopped');
    this.#runs.cut(roomId);
  }

  resume(roomId: string): void {
    this.#rooms.setPaused(roomId, false);
    this.#advance(roomId);
  }

  setRules(roomId: string, changes: Partial<RoomRules>, via: Via): void {
    this.#rooms.setRules(roomId, changes, via);
    this.#advance(roomId);
  }

  cutTurn(roomId: string, turnId: string): void {
    const active = this.#active.get(roomId);
    if (active?.turn.open && active.turn.id === turnId) this.#cut(active, 'skipped');
  }

  setMuted(roomId: string, agentId: string, muted: boolean): void {
    this.#rooms.setMuted(roomId, agentId, muted);
    this.#advance(roomId);
  }

  removeAgent(roomId: string, agentId: string): void {
    const { run } = this.#rooms.find(roomId);
    this.#rooms.leave(roomId, agentId, HUMAN_ID);
    const active = this.#active.get(roomId);
    if (active?.turn.open && active.turn.agentId === agentId) this.#cut(active, 'removed');
    if (run?.state === 'running' && run.requestedBy === agentId) this.#runs.cut(roomId, run.id);
    this.#advance(roomId);
  }

  setRepo(roomId: string, repo: string | null): void {
    const room = this.#rooms.find(roomId);
    if (room.repo === repo) return;
    this.#rooms.requireNoBlindRound(roomId);
    this.#rooms.requireNoChanges(room);
    this.#cutForRepo(roomId);
    this.#runs.cut(roomId);
    this.#rooms.setRepo(roomId, repo);
  }

  setEditor(roomId: string, agentId: string | null): void {
    const { repo, editor, participants } = this.#rooms.find(roomId);
    if (editor === agentId) return;
    this.#rooms.requireNoBlindRound(roomId);
    const agent = participants.find(({ id }) => id === agentId);
    if (agentId !== null && agent?.adapter !== 'external' && !this.#adapters.has(agent?.adapter ?? '')) {
      throw new RequestError(400, 'Solo puede editar un agente de esta sala.');
    }
    if (repo) this.#cutForRepo(roomId);
    this.#rooms.setEditor(roomId, agentId);
  }

  #retry({ roomId, turn, blind }: RoomEvent): void {
    this.#enqueue(roomId, blind ? [] : [turn!.agentId]);
  }

  #reportRun(roomId: string): void {
    const { run, editor, participants } = this.#rooms.find(roomId);
    const agent = participants.find(({ id }) => id === editor);
    if (!run || !agent || agent.muted || agent.adapter === 'external' || run.requestedBy !== agent.id || !NEWS_FOR_EDITOR.has(run.state)) return;
    this.#enqueue(roomId, [agent.id]);
  }

  #cutForRepo(roomId: string): void {
    const active = this.#active.get(roomId);
    if (active?.turn.open) this.#cut(active, 'repo');
  }

  async close(): Promise<void> {
    this.#closing = true;
    this.#unsubscribe();
    const active = [...this.#active.values()];
    for (const turn of active) this.#cut(turn, 'closing');
    await Promise.all(active.map((turn) => turn.done));
  }

  #cut(active: ActiveTurn, reason: CutReason): void {
    active.turn.open = false;
    active.cut ??= reason;
    active.abort.abort();
  }

  #receive(event: RoomEvent): void {
    if (event.blind && event.author !== HUMAN_ID) return;
    const { participants, blind } = this.#rooms.find(event.roomId);
    const mentionedFirst = ({ id }: Participant) => (event.mentions.includes(id) ? 0 : 1);
    const called = participants
      .filter(({ id, adapter }) => event.called.includes(id) && this.#adapters.has(adapter))
      .sort((a, b) => mentionedFirst(a) - mentionedFirst(b));
    const muted = participants.filter(({ id, muted }) => muted && event.mentions.includes(id));
    if (called.length === 0 && muted.length === 0 && !blind) return;
    this.#enqueue(event.roomId, called.map(({ id }) => id), muted);
  }

  #enqueue(roomId: string, agentIds: string[], muted: Participant[] = []): void {
    const queue = this.#rooms.queue(roomId);
    for (const id of agentIds) queue.add(id);

    // Avisar e iniciar turnos registra eventos: hacerlo acá los entregaría antes que el que los causó.
    queueMicrotask(() => {
      if (this.#closing) return;
      try {
        if (muted.length > 0) this.#rooms.addNotice(roomId, describeMuted(muted));
        this.#advance(roomId);
      } catch (error) {
        console.error('No se pudo iniciar un turno:', error);
      }
    });
  }

  #advance(roomId: string): void {
    if (this.#closing || this.#active.has(roomId)) return;
    this.#rooms.settleBlindRound(roomId);
    const queue = this.#rooms.queue(roomId);
    const { status, paused, rules, roundMessages, blind } = this.#rooms.find(roomId);
    if (paused) return;
    if (blind) {
      const convened = this.#rooms.nextBlind(roomId);
      if (convened) this.#start(roomId, convened);
      return;
    }
    if (queue.size === 0) return;
    if (status === 'stopped') {
      queue.clear();
      return;
    }
    if (status === 'limit') return;
    if (roundIsFull({ rules, roundMessages })) {
      this.#rooms.reachLimit(roomId);
      return;
    }

    const [agentId] = queue;
    queue.delete(agentId!);
    this.#start(roomId, agentId!);
  }

  #start(roomId: string, agentId: string): void {
    const agent = this.#rooms.find(roomId).participants.find(({ id }) => id === agentId)!;
    const active: ActiveTurn = {
      turn: this.#rooms.startTurn(roomId, agentId),
      token: newToken(),
      adapter: this.#adapters.get(agent.adapter)!,
      abort: new AbortController(),
      cut: null,
      done: Promise.resolve(),
    };
    this.#active.set(roomId, active);
    active.done = this.#play(active);
  }

  async #play(active: ActiveTurn): Promise<void> {
    const { turn } = active;
    const start = performance.now();
    let end: TurnEnd;
    try {
      const attempt = await this.#attemptTurn(active);
      this.#publishUnsent(active, attempt);
      end = this.#describeEnd(active, attempt, Math.round(performance.now() - start));
    } catch (error) {
      console.error('Falló un turno:', error);
      end =
        active.cut === 'removed'
          ? { markRead: false, details: { outcome: 'removed' } }
          : {
              error: `No se pudo completar el turno de ${turn.agentName} por un error interno.`,
              markRead: false,
              details: { outcome: 'failed' },
            };
    }

    turn.open = false;
    try {
      this.#rooms.finishTurn(turn, end);
    } catch (error) {
      console.error('No se pudo registrar el final de un turno:', error);
    }
    this.#active.delete(turn.roomId);
    try {
      this.#advance(turn.roomId);
    } catch (error) {
      console.error('No se pudo iniciar el turno siguiente:', error);
    }
  }

  async #attemptTurn(active: ActiveTurn): Promise<Attempt> {
    const { roomId, agentId } = active.turn;
    const sessionId = this.#rooms.session(roomId, agentId);
    const attempt = await this.#launch(active, sessionId);
    if (!sessionId || !attempt.sessionLost || active.cut) return attempt;
    this.#rooms.saveSession(roomId, agentId, null);
    return this.#launch(active, null);
  }

  async #launch(active: ActiveTurn, sessionId: string | null): Promise<Attempt> {
    const { turn, token, adapter, abort } = active;
    const room = this.#rooms.find(turn.roomId);
    const agent = room.participants.find(({ id }) => id === turn.agentId)!;
    const continuing = sessionId !== null;
    const request: TurnRequest = {
      sessionId,
      system: TURN_SYSTEM,
      prompt: buildPrompt(
        room,
        turn,
        this.#rooms.turnContext(turn, continuing),
        continuing,
        this.#documents.summary(room.id),
        this.#changes.summary(room.id),
        this.#runs.recent(room.id),
        this.#rooms.askForTurn(turn),
      ),
      model: agent.model,
      workdir: this.#rooms.workdir(room.id),
      mcpUrl: this.#mcpUrl,
      token,
    };

    const inactivity = awakeTimer(adapter.inactivityTimeoutMs, () => this.#cut(active, 'inactive'));
    let command: string | null = null;
    try {
      for await (const event of adapter.run(request, abort.signal)) {
        inactivity.restart();
        if (event.type === 'launched') command = event.command;
        else if (event.type === 'session') {
          if (turn.open) this.#rooms.saveSession(room.id, agent.id, event.sessionId);
        } else if (event.type === 'result') return { ...event.result, command };
      }
    } finally {
      inactivity.stop();
    }
    throw new Error(`El adaptador ${adapter.id} terminó sin resultado.`);
  }

  #publishUnsent({ turn, cut }: ActiveTurn, { ok, finalText = '' }: Attempt): void {
    if (!ok || cut || turn.answered || turn.passed || !finalText.trim()) return;
    this.#rooms.answerTurn(turn, { body: finalText, unsent: true });
  }

  #describeEnd({ turn, adapter, cut }: ActiveTurn, attempt: Attempt, durationMs: number): TurnEnd {
    const { ok, error, command, exitCode, usage } = attempt;
    const outcome = cut ?? (ok ? 'completed' : 'failed');
    const end: TurnEnd = {
      markRead: outcome === 'completed',
      details: {
        outcome,
        command,
        exitCode,
        durationMs,
        usage,
        ...(turn.passed && { passed: true }),
        ...(turn.repoFiles.size > 0 && { repoFiles: [...turn.repoFiles] }),
        ...(turn.repoChanged.size > 0 && { repoChanged: [...turn.repoChanged] }),
        ...(outcome === 'failed' && { error }),
      },
    };
    const name = turn.agentName;
    if (turn.answered || cut === 'stopped' || cut === 'removed') return end;
    if (turn.passed) {
      return this.#rooms.wasMentioned(turn) ? { ...end, note: passNote(name) } : end;
    }
    const edited = turn.edits > 0 || turn.repoEdits > 0;
    const kept = edited ? ' Lo que ya había editado quedó guardado.' : '';
    if (cut === 'skipped') return { ...end, note: `Cortaste el turno de ${name}.${kept}` };
    if (cut === 'repo') {
      return { ...end, note: `El turno de ${name} se cortó porque cambió el acceso al repo. Si lo volvés a mencionar, sigue.${kept}` };
    }
    if (cut === 'closing') {
      return { ...end, note: `El turno de ${name} se interrumpió porque la app se cerró.${kept}` };
    }
    if (cut === 'inactive') {
      const limit = minutesFormat.format(adapter.inactivityTimeoutMs / 60_000);
      return {
        ...end,
        error: `Corté el turno de ${name}: pasó ${limit} sin dar señales de vida. Si lo volvés a mencionar, retoma la charla.${kept}`,
      };
    }
    if (ok) return edited ? end : { ...end, note: `${name} terminó su turno sin responder.` };
    return { ...end, error: `${name} no pudo responder. ${error}${kept}` };
  }
}
