import type { RoomEvent } from '../shared/types.ts';
import type { AgentAdapter, TurnRequest, TurnResult } from './adapters/adapter.ts';
import { newToken } from './agents.ts';
import { RequestError } from './errors.ts';
import { buildPrompt, TURN_SYSTEM } from './prompt.ts';
import type { Rooms, Turn, TurnEnd } from './rooms.ts';

type CutReason = 'stopped' | 'inactive' | 'closing';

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
  adapters: AgentAdapter[];
  mcpUrl: string;
}

const minutesFormat = new Intl.NumberFormat('es-AR', {
  style: 'unit',
  unit: 'minute',
  unitDisplay: 'long',
  maximumFractionDigits: 1,
});

export class Moderator {
  readonly #rooms: Rooms;
  readonly #adapters: Map<string, AgentAdapter>;
  readonly #mcpUrl: string;
  readonly #queues = new Map<string, Set<string>>();
  readonly #active = new Map<string, ActiveTurn>();
  #unsubscribe = () => {};
  #closing = false;

  constructor({ rooms, adapters, mcpUrl }: ModeratorOptions) {
    this.#rooms = rooms;
    this.#adapters = new Map(adapters.map((adapter) => [adapter.id, adapter]));
    this.#mcpUrl = mcpUrl;
  }

  // Recién con el puerto tomado: otra copia de la app abierta puede tener turnos en marcha en la misma base.
  start(): void {
    this.#rooms.closeLostTurns();
    this.#unsubscribe = this.#rooms.subscribe((notice) => {
      if (notice.type !== 'event' || notice.event.type !== 'message') return;
      // Un turno registra eventos: iniciarlo durante el aviso los entregaría antes que este mensaje.
      queueMicrotask(() => this.#enqueueMentioned(notice.event));
    });
  }

  turnByToken(token: string): Turn | undefined {
    for (const active of this.#active.values()) {
      if (active.token === token && active.turn.open) return active.turn;
    }
    return undefined;
  }

  async requireAvailable(adapterId: string): Promise<void> {
    const found = await this.#adapters.get(adapterId)?.detect();
    if (!found?.ok) throw new RequestError(409, found?.problem ?? 'Ese tipo de agente no está disponible.');
  }

  stop(roomId: string): void {
    const active = this.#active.get(roomId);
    if (!active?.turn.open) return;
    this.#queues.delete(roomId);
    this.#rooms.halt(roomId, 'stopped');
    this.#cut(active, 'stopped');
  }

  async close(): Promise<void> {
    this.#closing = true;
    this.#unsubscribe();
    this.#queues.clear();
    const active = [...this.#active.values()];
    for (const turn of active) this.#cut(turn, 'closing');
    await Promise.all(active.map((turn) => turn.done));
  }

  #cut(active: ActiveTurn, reason: CutReason): void {
    active.turn.open = false;
    active.cut ??= reason;
    active.abort.abort();
  }

  #enqueueMentioned(event: RoomEvent): void {
    if (this.#closing || event.mentions.length === 0) return;
    try {
      const managed = this.#rooms
        .find(event.roomId)
        .participants.filter(({ id, adapter }) => event.mentions.includes(id) && this.#adapters.has(adapter));
      if (managed.length === 0) return;
      const queue = this.#queues.get(event.roomId) ?? new Set();
      this.#queues.set(event.roomId, queue);
      for (const { id } of managed) queue.add(id);
      this.#advance(event.roomId);
    } catch (error) {
      console.error('No se pudo encolar un turno:', error);
    }
  }

  #advance(roomId: string): void {
    const queue = this.#queues.get(roomId);
    if (this.#closing || this.#active.has(roomId) || !queue?.size) return;

    const { status, participants } = this.#rooms.find(roomId);
    if (status === 'paused' || status === 'stopped') {
      queue.clear();
      return;
    }
    const { maxAgentMessagesPerRound: limit } = this.#rooms.rules(roomId);
    if (this.#rooms.agentMessagesInRound(roomId) >= limit) {
      queue.clear();
      this.#rooms.halt(
        roomId,
        'paused',
        `Los agentes llegaron al tope de ${limit} mensajes seguidos. Escribí algo para que sigan.`,
      );
      return;
    }

    const [agentId] = queue;
    queue.delete(agentId!);
    const agent = participants.find(({ id }) => id === agentId)!;
    const active: ActiveTurn = {
      turn: this.#rooms.startTurn(roomId, agentId!),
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
      end = this.#describeEnd(active, attempt, Math.round(performance.now() - start));
    } catch (error) {
      console.error('Falló un turno:', error);
      end = {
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
      prompt: buildPrompt(room, turn, this.#rooms.turnContext(turn, continuing), continuing),
      model: agent.model,
      workdir: this.#rooms.workdir(room.id),
      mcpUrl: this.#mcpUrl,
      token,
    };

    const inactivity = setTimeout(() => this.#cut(active, 'inactive'), adapter.inactivityTimeoutMs);
    let command: string | null = null;
    try {
      for await (const event of adapter.run(request, abort.signal)) {
        inactivity.refresh();
        if (event.type === 'launched') command = event.command;
        else if (event.type === 'session') this.#rooms.saveSession(room.id, agent.id, event.sessionId);
        else if (event.type === 'result') return { ...event.result, command };
      }
    } finally {
      clearTimeout(inactivity);
    }
    throw new Error(`El adaptador ${adapter.id} terminó sin resultado.`);
  }

  #describeEnd({ turn, adapter, cut }: ActiveTurn, attempt: Attempt, durationMs: number): TurnEnd {
    const { ok, error, command, exitCode, usage } = attempt;
    const outcome = cut ?? (ok ? 'completed' : 'failed');
    const end: TurnEnd = {
      markRead: outcome === 'completed',
      details: { outcome, command, exitCode, durationMs, usage, ...(outcome === 'failed' && { error }) },
    };
    const name = turn.agentName;
    if (cut === 'stopped') return { ...end, note: `Detuviste el turno de ${name}.` };
    if (turn.answered) return end;
    if (cut === 'closing') return { ...end, note: `El turno de ${name} se interrumpió porque la app se cerró.` };
    if (cut === 'inactive') {
      const limit = minutesFormat.format(adapter.inactivityTimeoutMs / 60_000);
      return {
        ...end,
        error: `Corté el turno de ${name}: pasó ${limit} sin dar señales de vida. Si lo volvés a mencionar, retoma la charla.`,
      };
    }
    if (ok) return { ...end, note: `${name} terminó su turno sin responder.` };
    return { ...end, error: `${name} no pudo responder. ${error}` };
  }
}
