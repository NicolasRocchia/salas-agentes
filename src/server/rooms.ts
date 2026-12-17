import { randomUUID } from 'node:crypto';
import { mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { ADAPTERS } from '../shared/adapters.ts';
import type { BlindState, EventType, Participant, Person, Room, RoomEvent, RoomRules, RoomStatus, Run } from '../shared/types.ts';
import { HUMAN_ID, SYSTEM_ID, transaction } from './db.ts';
import { RequestError } from './errors.ts';
import { mentionedKeys, nameKey, withoutCode } from './names.ts';
import { ENVELOPE_BYTES, MAX_RESPONSE_BYTES, sizeOf } from './response.ts';

export type Notice = { type: 'room'; room: Room } | { type: 'event'; event: RoomEvent };
type Listener = (notice: Notice) => void;

interface BlindRound {
  readonly question: number;
  readonly agents: Map<string, BlindState>;
  dismissed: boolean;
}

export interface Turn {
  readonly id: string;
  readonly roomId: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly startedAt: string;
  // Último evento que el agente puede ver: lo posterior queda para su próximo turno.
  readonly frontier: number;
  readonly blind: BlindRound | null;
  open: boolean;
  answered: boolean;
  passed: boolean;
  edits: number;
  repoBytes: number;
  readonly repoFiles: Set<string>;
  repoEdits: number;
  readonly repoChanged: Set<string>;
}

export interface TurnEnd {
  note?: string;
  error?: string;
  markRead: boolean;
  details: Record<string, unknown>;
}

export interface TurnContext {
  events: RoomEvent[];
  omittedSince: number | null;
  people: Person[];
}

export interface Page {
  events: RoomEvent[];
  nextCursor: number;
  hasMore: boolean;
}

interface NewMessage {
  roomId: string;
  author: string;
  body: string;
  clientId?: string;
  mentions?: string[];
  blind?: boolean;
}

type PostResult = { event: RoomEvent; created: boolean };
type Rejection = { rejected: string; limitEvent: RoomEvent | null };

type TurnReply = Pick<NewMessage, 'body' | 'mentions'>;

export interface NewEvent {
  roomId: string;
  type: EventType;
  author: string;
  body?: string;
  clientId?: string;
  mentions?: string[];
  details?: Record<string, unknown>;
}

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });
const MAX_PROMPT_CHARS = 40_000;
const MAX_PAGE_BYTES = MAX_RESPONSE_BYTES - ENVELOPE_BYTES;

const DEFAULT_RULES: RoomRules = {
  responders: 'mentioned',
  maxAgentMessagesPerRound: 6,
};

const MAX_ACCEPTED_COMMANDS = 3;
const MAX_EXTERNALS = 10;

const SELECT_ROOM = `
  SELECT id, name, status, paused, rules, repo, editor, repo_version AS repoVersion,
         (SELECT COUNT(*) FROM repo_changes WHERE room_id = rooms.id) AS pendingChanges, created_at AS createdAt
  FROM rooms`;
export const SELECT_RUN = `
  SELECT r.id, r.command, r.state, r.requested_by AS requestedBy, a.name AS requesterName, r.reason,
         r.repo_version AS repoVersion, r.exit_code AS exitCode, r.started_at AS startedAt
  FROM repo_runs r JOIN agents a ON a.id = r.requested_by WHERE r.room_id = ?`;
const SELECT_EVENT = `
  SELECT e.seq, e.room_id AS roomId, e.type, e.author, a.name AS authorName,
         a.color AS authorColor, e.body, e.meta, e.created_at AS createdAt
  FROM events e JOIN agents a ON a.id = e.author`;

// Cada turno ya trae el resumen de los cambios pendientes: los eventos uno por uno taparían la charla.
const FOR_AGENTS = `e.type NOT IN ('turn_start', 'turn_end', 'error', 'repo_edit', 'run_start')`;
const LIMIT_REACHED = 'Los agentes llegaron al tope de la ronda y falta que escriba la persona';
// Una pausa o un cambio de regla no justifican que un agente externo gaste un turno en leerlos.
const WAKES_AGENTS = `e.type IN ('message', 'join')`;

type EventRow = Omit<RoomEvent, 'mentions' | 'document' | 'turn' | 'blind' | 'repoFiles' | 'repoChanged'> & { meta: string | null };

function toEvent(row: unknown): RoomEvent {
  const { meta, ...event } = row as EventRow;
  const { mentions = [], version, section, turnId, agent, blind, repoFiles = [], repoChanged = [] } = JSON.parse(meta ?? '{}');
  return {
    ...event,
    mentions,
    document: event.type === 'doc_patch' ? { version, section } : null,
    turn: turnId && agent ? { id: turnId, agentId: agent } : null,
    blind: Boolean(blind),
    repoFiles,
    repoChanged,
  };
}

function takePage(
  rows: Iterable<unknown>,
  max: number,
  measure: (event: RoomEvent) => number,
): { events: RoomEvent[]; hasMore: boolean } {
  const events: RoomEvent[] = [];
  let size = 0;
  for (const row of rows) {
    const event = toEvent(row);
    size += measure(event);
    // Un evento que solo no entra igual se entrega: si no, la lectura no avanzaría nunca.
    if (events.length > 0 && size > max) return { events, hasMore: true };
    events.push(event);
  }
  return { events, hasMore: false };
}

function describeRules(before: RoomRules, after: RoomRules): string {
  const changes: string[] = [];
  if (before.responders !== after.responders) {
    changes.push(
      after.responders === 'all'
        ? 'Si escribís sin mencionar a nadie, responden todos por turnos.'
        : 'Responde solo el mencionado.',
    );
  }
  if (before.maxAgentMessagesPerRound !== after.maxAgentMessagesPerRound) {
    changes.push(`El tope por ronda pasó de ${before.maxAgentMessagesPerRound} a ${after.maxAgentMessagesPerRound}.`);
  }
  return changes.join(' ');
}

export function requireOpen(turn: Turn): void {
  if (!turn.open) throw new RequestError(409, 'Tu turno ya terminó.');
}

export function requireNotBlind(turn: Turn): void {
  if (turn.blind) {
    throw new RequestError(409, 'En una ronda a ciegas no se edita ni se piden corridas. Respondé con send.');
  }
}

const isBusy = ({ agents }: BlindRound) =>
  [...agents.values()].some((state) => state === 'pending' || state === 'thinking');

export class Rooms {
  readonly #db: DatabaseSync;
  readonly #workdirRoot: string;
  readonly #listeners = new Set<Listener>();
  readonly #turns = new Map<string, Turn>();
  readonly #queues = new Map<string, Set<string>>();
  readonly #blindRounds = new Map<string, BlindRound>();

  constructor(db: DatabaseSync, workdirRoot: string) {
    this.#db = db;
    this.#workdirRoot = workdirRoot;
  }

  list(): Room[] {
    const rows = this.#db.prepare(`${SELECT_ROOM} ORDER BY rowid`).all();
    return rows.map((row) => this.#toRoom(row));
  }

  find(reference: string): Room {
    const rooms = this.list();
    const byId = rooms.find((room) => room.id === reference);
    if (byId) return byId;
    const byName = rooms.filter((room) => nameKey(room.name) === nameKey(reference));
    if (byName.length === 1) return byName[0]!;

    const problem = byName.length > 1 ? 'Hay varias salas con ese nombre: usá el id.' : 'No existe esa sala.';
    const options = (byName.length > 1 ? byName : rooms).map((room) => `- ${room.name} (${room.id})`);
    throw new RequestError(404, [problem, 'Salas disponibles:', ...options].join('\n'));
  }

  workdir(roomId: string): string {
    return this.#db.prepare('SELECT workdir FROM rooms WHERE id = ?').get(roomId)!.workdir as string;
  }

  create(name: string): Room {
    const id = randomUUID();
    const workdir = join(this.#workdirRoot, id);
    mkdirSync(workdir, { recursive: true });

    let event: RoomEvent;
    try {
      event = transaction(this.#db, () => {
        this.#db
          .prepare('INSERT INTO rooms (id, name, rules, workdir, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(id, name, JSON.stringify(DEFAULT_RULES), workdir, new Date().toISOString());
        return this.#addParticipant(id, HUMAN_ID);
      });
    } catch (error) {
      rmdirSync(workdir);
      throw error;
    }

    const room = this.#requireRoom(id);
    this.#publish({ type: 'room', room });
    this.#publish({ type: 'event', event });
    return room;
  }

  // Con createAgent, el alta y el ingreso se guardan juntos: si algo falla, no queda un agente suelto.
  join(roomId: string, agent: string | { createAgent: () => string }): void {
    const event = transaction(this.#db, () => {
      const room = this.#requireRoom(roomId);
      const agentId = typeof agent === 'string' ? agent : agent.createAgent();
      if (this.#isMember(roomId, agentId)) return null;
      this.#requireRoomFor(room, agentId);
      return this.#addParticipant(roomId, agentId);
    });
    this.#publishRoom(roomId);
    if (event) this.#publish({ type: 'event', event });
  }

  leave(roomId: string, agentId: string, by: string): void {
    this.change(roomId, ({ participants }) => {
      const agent = participants.find(({ id }) => id === agentId);
      if (!agent) throw new RequestError(404, 'Ese agente no está en la sala.');
      if (agent.adapter !== 'external') {
        throw new RequestError(409, 'Solo se puede quitar a un agente que se conectó por su cuenta.');
      }
      this.#db.prepare('UPDATE room_agents SET present = 0 WHERE room_id = ? AND agent_id = ?').run(roomId, agentId);
      return {
        type: 'leave',
        author: by,
        body: by === agentId ? `${agent.name} salió de la sala.` : `${agent.name} queda fuera de la sala.`,
        details: { agent: agentId },
      };
    });
  }

  everyone(roomId: string): Person[] {
    return this.#db
      .prepare(
        `SELECT a.id, a.name, a.adapter, a.color FROM room_agents ra JOIN agents a ON a.id = ra.agent_id
         WHERE ra.room_id = ?`,
      )
      .all(roomId) as unknown as Person[];
  }

  requireMember(roomId: string, agentId: string): void {
    if (this.#isMember(roomId, agentId)) return;
    const left = this.everyone(roomId).some(({ id }) => id === agentId);
    throw new RequestError(
      403,
      left
        ? 'Ya no estás en esa sala. Dejá de escuchar y avisale a la persona. Volvé a entrar solo si te lo pide.'
        : 'Todavía no entraste a esa sala. Usá room_join primero.',
    );
  }

  postMessage(message: NewMessage): PostResult {
    const round = message.author === HUMAN_ID ? this.#blindRounds.get(message.roomId) : undefined;
    const started = { blind: null as BlindRound | null, closing: null as RoomEvent | null };
    const result = transaction(this.#db, (): PostResult | Rejection => {
      const room = this.#requireRoom(message.roomId);
      const previous = message.clientId && this.#findByClientId(message, message.clientId);
      if (previous) {
        if (previous.body !== message.body || previous.blind !== Boolean(message.blind)) {
          throw new RequestError(409, 'Ese client_id ya se usó con otro mensaje.');
        }
        return { event: previous, created: false };
      }
      const rejection = message.author !== HUMAN_ID && this.#rejectAgent(room, message.author);
      if (rejection) return rejection;
      const mentions = this.#resolveMentions(room.participants, message);
      if (message.author === HUMAN_ID && (room.status === 'limit' || room.status === 'stopped')) {
        this.#setStatus(room.id, room.turn ? 'running' : 'idle');
      }
      const convened = message.blind ? this.#convene(room, mentions) : null;
      if (round && !isBusy(round)) started.closing = this.#insertBlindEnd(room, round);
      const event = this.#insertEvent({
        ...message,
        mentions,
        type: 'message',
        ...(convened && { details: { blind: true } }),
      });
      if (convened) {
        const agents = new Map(convened.map((id): [string, BlindState] => [id, 'pending']));
        started.blind = { question: event.seq, agents, dismissed: false };
      }
      return { event, created: true };
    });

    // El rechazo se lanza recién acá: dentro de la transacción desharía el paso a 'limit'.
    if ('rejected' in result) {
      if (result.limitEvent) this.#publishChange(result.limitEvent);
      throw new RequestError(409, result.rejected);
    }
    if (result.created) {
      if (started.closing) this.#blindRounds.delete(message.roomId);
      else if (round) round.dismissed = true;
      if (started.blind) this.#blindRounds.set(message.roomId, started.blind);
      if (started.closing) this.#publish({ type: 'event', event: started.closing });
      this.#publishChange(result.event);
    }
    return result;
  }

  #convene({ id, turn, queue, run, rules, participants }: Room, mentions: string[]): string[] {
    const round = this.#blindRounds.get(id);
    if (round && isBusy(round)) throw new RequestError(409, 'Ya hay una ronda a ciegas en curso.');
    if (turn || queue.length > 0) {
      throw new RequestError(409, 'Para empezar una ronda a ciegas, esperá a que terminen los turnos o detené la sala.');
    }
    if (run?.state === 'running') {
      throw new RequestError(409, 'Para empezar una ronda a ciegas, esperá a que termine la corrida.');
    }
    const convened = participants.filter(
      (participant) =>
        Object.hasOwn(ADAPTERS, participant.adapter) &&
        !participant.muted &&
        (mentions.length === 0 || mentions.includes(participant.id)),
    );
    if (convened.length < 2) {
      throw new RequestError(
        409,
        'Una ronda a ciegas necesita al menos dos agentes que lance la app y no estén en silencio. Mencionalos, o no menciones a nadie para convocar a todos.',
      );
    }
    if (convened.length > rules.maxAgentMessagesPerRound) {
      throw new RequestError(
        409,
        `El tope por ronda es ${rules.maxAgentMessagesPerRound} y convocaste a ${convened.length} agentes. Subilo en las reglas de la sala.`,
      );
    }
    return convened.map((participant) => participant.id);
  }

  #insertBlindEnd({ id, participants }: Room, { agents }: BlindRound): RoomEvent {
    const namesOf = (answered: boolean) =>
      participants
        .filter((participant) => agents.has(participant.id) && (agents.get(participant.id) === 'answered') === answered)
        .map(({ name }) => name);
    const answered = namesOf(true);
    const silent = namesOf(false);
    const summary =
      answered.length === 0
        ? 'No respondió nadie.'
        : `${answered.length === 1 ? 'Respondió' : 'Respondieron'} ${listFormat.format(answered)}.`;
    const missing = answered.length > 0 && silent.length > 0 ? ` Sin respuesta: ${listFormat.format(silent)}.` : '';
    return this.#insertEvent({
      roomId: id,
      type: 'notice',
      author: SYSTEM_ID,
      body: `Fin de la ronda a ciegas. ${summary}${missing}`,
    });
  }

  nextBlind(roomId: string): string | undefined {
    const agents = this.#blindRounds.get(roomId)?.agents ?? [];
    return [...agents].find(([, state]) => state === 'pending')?.[0];
  }

  settleBlindRound(roomId: string): void {
    const round = this.#blindRounds.get(roomId);
    if (!round || isBusy(round)) return;
    const canRetry = [...round.agents.values()].includes('failed');
    if (canRetry && !round.dismissed) return;
    const event = transaction(this.#db, () => this.#insertBlindEnd(this.#requireRoom(roomId), round));
    this.#blindRounds.delete(roomId);
    this.#publishChange(event);
  }

  cancelBlindRound(roomId: string): void {
    this.#blindRounds.delete(roomId);
  }

  requireNoBlindRound(roomId: string): void {
    if (this.#blindRounds.has(roomId)) {
      throw new RequestError(409, 'Primero tiene que terminar la ronda a ciegas.');
    }
  }

  #rejectAgent(room: Room, agentId: string): Rejection | null {
    const free = room.rules.maxAgentMessagesPerRound - room.roundMessages;
    const blocked = this.blockedReason(room, agentId);
    if (blocked) {
      const reachesLimit = free <= 0 && room.status !== 'limit' && blocked === LIMIT_REACHED;
      return {
        rejected: `${blocked}: no se publicó. Podés seguir leyendo.`,
        limitEvent: reachesLimit ? this.#enterLimit(room) : null,
      };
    }
    const turn = this.#turns.get(room.id);
    if (free === 1 && turn?.open && !turn.answered && !turn.passed) {
      return {
        rejected: `El último lugar de la ronda es de ${turn.agentName}, que está pensando: no se publicó.`,
        limitEvent: null,
      };
    }
    return null;
  }

  blockedReason(room: Room, agentId: string): string | null {
    if (room.paused) return 'La sala está en pausa';
    if (room.participants.find(({ id }) => id === agentId)?.muted) return 'Estás en silencio en esta sala';
    if (room.status === 'stopped') return 'La sala está detenida hasta que escriba la persona';
    if (this.#blindRounds.has(room.id)) return 'Hay una ronda a ciegas en curso';
    const full = room.roundMessages >= room.rules.maxAgentMessagesPerRound;
    return room.status === 'limit' || full ? LIMIT_REACHED : null;
  }

  queue(roomId: string): Set<string> {
    const queue = this.#queues.get(roomId) ?? new Set();
    this.#queues.set(roomId, queue);
    return queue;
  }

  startTurn(roomId: string, agentId: string): Turn {
    const id = randomUUID();
    const blind = this.#blindRounds.get(roomId) ?? null;
    const { turn, event } = transaction(this.#db, () => {
      const room = this.#requireRoom(roomId);
      const agent = room.participants.find((participant) => participant.id === agentId);
      if (!agent || room.turn) throw new Error('El turno no se puede iniciar.');
      const last = this.#db.prepare('SELECT MAX(seq) AS seq FROM events WHERE room_id = ?').get(roomId);
      const event = this.#insertEvent({
        roomId,
        type: 'turn_start',
        author: SYSTEM_ID,
        details: { turnId: id, agent: agentId },
      });
      this.#setStatus(roomId, 'running');
      this.#setAgentState(roomId, agentId, 'thinking');
      const turn: Turn = {
        id,
        roomId,
        agentId,
        agentName: agent.name,
        startedAt: event.createdAt,
        frontier: blind?.question ?? (last!.seq as number),
        blind,
        open: true,
        answered: false,
        passed: false,
        edits: 0,
        repoBytes: 0,
        repoFiles: new Set(),
        repoEdits: 0,
        repoChanged: new Set(),
      };
      return { turn, event };
    });
    this.#turns.set(roomId, turn);
    blind?.agents.set(agentId, 'thinking');
    this.#publishRoom(roomId);
    this.#publish({ type: 'event', event });
    return turn;
  }

  answerTurn(turn: Turn, reply: TurnReply): RoomEvent {
    const { event, created } = transaction(this.#db, () => {
      requireOpen(turn);
      const message: NewMessage = { ...reply, roomId: turn.roomId, author: turn.agentId, clientId: turn.id };
      const previous = this.#findByClientId(message, turn.id);
      if (previous) {
        if (previous.body === reply.body) return { event: previous, created: false };
        throw new RequestError(409, 'Ya respondiste en este turno. Terminá sin agregar nada.');
      }
      if (turn.passed) throw new RequestError(409, 'Ya pasaste en este turno. Terminá sin agregar nada.');
      const mentions = this.#resolveMentions(this.#requireRoom(turn.roomId).participants, message);
      const event = this.#insertEvent({ ...message, mentions, type: 'message', details: { turnId: turn.id, blind: turn.blind?.question } });
      this.#markRead(turn);
      return { event, created: true };
    });
    turn.answered = true;
    if (created) this.#publishChange(event);
    return event;
  }

  passTurn(turn: Turn): void {
    requireOpen(turn);
    if (turn.answered) throw new RequestError(409, 'Ya respondiste en este turno. Terminá sin agregar nada.');
    this.#markRead(turn);
    turn.passed = true;
  }

  finishTurn(turn: Turn, end: TurnEnd): void {
    turn.open = false;
    if (turn.blind) {
      const muted = this.find(turn.roomId).participants.find(({ id }) => id === turn.agentId)?.muted;
      const unanswered = end.error && !muted ? 'failed' : 'skipped';
      turn.blind.agents.set(turn.agentId, turn.answered ? 'answered' : unanswered);
    }
    const events = transaction(this.#db, () => {
      const system = { roomId: turn.roomId, author: SYSTEM_ID };
      const reference = { turnId: turn.id, agent: turn.agentId, ...(turn.blind && { blind: true }) };
      const events = end.error
        ? [this.#insertEvent({ ...system, type: 'error', body: end.error, details: reference })]
        : [];
      events.push(
        this.#insertEvent({
          ...system,
          type: 'turn_end',
          ...(end.note && { body: end.note }),
          details: { ...reference, ...end.details },
        }),
      );
      if (end.markRead) this.#markRead(turn);
      if (this.#requireRoom(turn.roomId).status === 'running') this.#setStatus(turn.roomId, 'idle');
      this.#setAgentState(turn.roomId, turn.agentId, 'waiting');
      return events;
    });
    this.#turns.delete(turn.roomId);
    for (const event of events) this.#publish({ type: 'event', event });
    this.#publishRoom(turn.roomId);
  }

  closeLostTurns(): void {
    const lost = this.#db
      .prepare(
        `SELECT ra.room_id AS roomId, ra.agent_id AS agentId, a.name FROM room_agents ra
         JOIN agents a ON a.id = ra.agent_id WHERE ra.state = 'thinking'`,
      )
      .all() as { roomId: string; agentId: string; name: string }[];
    transaction(this.#db, () => {
      for (const { roomId, agentId, name } of lost) {
        this.#insertEvent({
          roomId,
          type: 'turn_end',
          author: SYSTEM_ID,
          body: `El turno de ${name} se interrumpió porque la app se cerró.`,
          details: { agent: agentId, outcome: 'lost' },
        });
        this.#setAgentState(roomId, agentId, 'waiting');
        if (this.#requireRoom(roomId).status === 'running') this.#setStatus(roomId, 'idle');
      }
    });
  }

  setPaused(roomId: string, paused: boolean): void {
    this.change(roomId, (room) => {
      if (room.paused === paused) return null;
      this.#db.prepare('UPDATE rooms SET paused = ? WHERE id = ?').run(Number(paused), roomId);
      return paused
        ? { type: 'pause', author: HUMAN_ID, body: 'Sala en pausa.' }
        : { type: 'resume', author: HUMAN_ID, body: 'Fin de la pausa.' };
    });
  }

  stop(roomId: string): void {
    this.change(roomId, (room) => {
      if (room.status === 'stopped') return null;
      this.#setStatus(roomId, 'stopped');
      return { type: 'stop', author: HUMAN_ID, body: 'Sala detenida.' };
    });
  }

  retryTurn(roomId: string, turnId: string): void {
    let convene = () => {};
    const retry = (room: Room): Omit<NewEvent, 'roomId'> | null => {
      const failed = this.#db
        .prepare(
          `SELECT seq, json_extract(meta, '$.agent') AS agentId, json_extract(meta, '$.blind') AS blind FROM events
           WHERE room_id = ? AND type = 'error' AND json_extract(meta, '$.turnId') = ?`,
        )
        .get(roomId, turnId) as { seq: number; agentId: string; blind: number | null } | undefined;
      const agent = room.participants.find(({ id }) => id === failed?.agentId);
      if (!failed || !agent) throw new RequestError(404, 'Ese turno no se puede reintentar.');
      if (room.queue.includes(agent.id) || this.#startedAfter(roomId, agent.id, failed.seq)) return null;
      if (agent.muted) throw new RequestError(409, `${agent.name} está en silencio.`);
      if (room.status === 'stopped' || room.status === 'limit') {
        throw new RequestError(409, 'La sala está frenada. Escribí algo para que sigan.');
      }
      if (failed.blind) {
        const round = this.#blindRounds.get(roomId);
        if (round?.agents.get(agent.id) !== 'failed') {
          throw new RequestError(409, `La ronda a ciegas ya terminó. Mencioná a ${agent.name} para que responda viendo las demás respuestas.`);
        }
        convene = () => void round.agents.set(agent.id, 'pending');
      }
      return {
        type: 'retry',
        author: HUMAN_ID,
        body: `Reintento del turno de ${agent.name}.`,
        details: { turnId, agent: agent.id, ...(failed.blind && { blind: true }) },
      };
    };
    this.change(roomId, retry, () => convene());
  }

  #startedAfter(roomId: string, agentId: string, seq: number): boolean {
    return (
      this.#db
        .prepare(
          `SELECT 1 FROM events
           WHERE room_id = ? AND seq > ? AND type = 'turn_start' AND json_extract(meta, '$.agent') = ?`,
        )
        .get(roomId, seq, agentId) !== undefined
    );
  }

  reachLimit(roomId: string): void {
    const event = transaction(this.#db, () => this.#enterLimit(this.#requireRoom(roomId)));
    this.#publishChange(event);
  }

  setMuted(roomId: string, agentId: string, muted: boolean): void {
    const save = ({ participants }: Room): Omit<NewEvent, 'roomId'> | null => {
      const agent = participants.find(({ id, adapter }) => id === agentId && adapter !== 'human');
      if (!agent) throw new RequestError(404, 'Ese agente no está en la sala.');
      if (agent.muted === muted) return null;
      this.#db
        .prepare('UPDATE room_agents SET muted = ? WHERE room_id = ? AND agent_id = ?')
        .run(Number(muted), roomId, agentId);
      return muted
        ? { type: 'mute', author: HUMAN_ID, body: `${agent.name} queda en silencio.` }
        : { type: 'unmute', author: HUMAN_ID, body: `${agent.name} puede volver a hablar.` };
    };
    this.change(roomId, save, () => {
      const agents = this.#blindRounds.get(roomId)?.agents;
      const state = agents?.get(agentId);
      if (muted && (state === 'pending' || state === 'failed')) agents!.set(agentId, 'skipped');
    });
  }

  setRole(roomId: string, agentId: string, role: string | null): void {
    this.change(roomId, ({ participants }) => {
      const agent = participants.find(({ id, adapter }) => id === agentId && adapter !== 'human');
      if (!agent) throw new RequestError(404, 'Ese agente no está en la sala.');
      if (agent.role === role) return null;
      this.#db.prepare('UPDATE room_agents SET role = ? WHERE room_id = ? AND agent_id = ?').run(role, roomId, agentId);
      return {
        type: 'role',
        author: HUMAN_ID,
        body: role ? `Rol de ${agent.name}: ${role}` : `${agent.name} queda sin rol.`,
      };
    });
  }

  setRules(roomId: string, changes: Partial<RoomRules>): void {
    this.change(roomId, ({ rules }) => {
      const updated = { ...rules, ...changes };
      const body = describeRules(rules, updated);
      if (!body) return null;
      this.#db.prepare('UPDATE rooms SET rules = ? WHERE id = ?').run(JSON.stringify(updated), roomId);
      return { type: 'rules', author: HUMAN_ID, body };
    });
  }

  setRepo(roomId: string, repo: string | null): void {
    this.change(roomId, (room) => {
      if (room.repo === repo) return null;
      this.requireNoChanges(room);
      this.#db
        .prepare(`UPDATE rooms SET repo = ?, editor = NULL, repo_version = repo_version + 1 WHERE id = ?`)
        .run(repo, roomId);
      this.#db.prepare(`UPDATE repo_runs SET state = 'withdrawn' WHERE room_id = ? AND state = 'pending'`).run(roomId);
      // Una sesión empezada conserva las instrucciones y el contenido del repo anterior.
      this.#db.prepare('UPDATE room_agents SET session_id = NULL WHERE room_id = ?').run(roomId);
      return {
        type: 'repo',
        author: HUMAN_ID,
        body: repo ? `Los agentes pueden leer el repo ${repo}.` : 'Los agentes ya no pueden leer el repo.',
      };
    });
  }

  setEditor(roomId: string, agentId: string | null): void {
    this.change(roomId, (room) => {
      if (room.editor === agentId) return null;
      if (!room.repo) throw new RequestError(409, 'Primero asociá un repo.');
      this.#db.prepare('UPDATE rooms SET editor = ? WHERE id = ?').run(agentId, roomId);
      for (const id of [room.editor, agentId]) if (id) this.saveSession(roomId, id, null);
      const name = room.participants.find(({ id }) => id === agentId)?.name;
      return {
        type: 'repo',
        author: HUMAN_ID,
        body: name
          ? `${name} puede editar una copia del repo. Los demás solo lo leen, y nada llega a tu carpeta hasta que lo apliques.`
          : 'Ningún agente puede editar el repo: quedó en solo lectura.',
      };
    });
  }

  requireNoChanges({ pendingChanges }: Room): void {
    if (pendingChanges > 0) throw new RequestError(409, 'Primero aplicá o descartá los cambios pendientes.');
  }

  addNotice(roomId: string, body: string): void {
    this.change(roomId, () => ({ type: 'notice', author: SYSTEM_ID, body }));
  }

  change(
    roomId: string,
    apply: (room: Room) => Omit<NewEvent, 'roomId'> | null,
    onSaved: () => void = () => {},
  ): RoomEvent | null {
    const event = transaction(this.#db, () => {
      const change = apply(this.#requireRoom(roomId));
      return change && this.#insertEvent({ ...change, roomId });
    });
    if (event) {
      onSaved();
      this.#publishChange(event);
    }
    return event;
  }

  editsInRound(roomId: string, agentId: string): number {
    const row = this.#db
      .prepare(
        `SELECT COUNT(*) AS total FROM events WHERE room_id = ? AND type = 'doc_patch' AND author = ? AND seq >
           (SELECT COALESCE(MAX(seq), 0) FROM events WHERE room_id = ? AND type = 'message' AND author = ?)`,
      )
      .get(roomId, agentId, roomId, HUMAN_ID);
    return row!.total as number;
  }

  #enterLimit({ id, rules }: Room): RoomEvent {
    this.#setStatus(id, 'limit');
    return this.#insertEvent({
      roomId: id,
      type: 'pause',
      author: SYSTEM_ID,
      body: `Los agentes llegaron al tope de la ronda: ${rules.maxAgentMessagesPerRound}.`,
    });
  }

  #agentMessagesInRound(roomId: string): number {
    const row = this.#db
      .prepare(
        `WITH last AS (
           SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE room_id = ? AND type = 'message' AND author = ?
         )
         SELECT COUNT(*) AS total FROM events e, last WHERE e.room_id = ? AND e.type = 'message' AND e.seq > last.seq
           AND COALESCE(json_extract(e.meta, '$.blind'), last.seq) = last.seq`,
      )
      .get(roomId, HUMAN_ID, roomId);
    return row!.total as number;
  }

  session(roomId: string, agentId: string): string | null {
    const row = this.#db
      .prepare('SELECT session_id AS id FROM room_agents WHERE room_id = ? AND agent_id = ?')
      .get(roomId, agentId);
    return row!.id as string | null;
  }

  saveSession(roomId: string, agentId: string, sessionId: string | null): void {
    this.#db
      .prepare('UPDATE room_agents SET session_id = ? WHERE room_id = ? AND agent_id = ?')
      .run(sessionId, roomId, agentId);
  }

  turnContext(turn: Turn, continuing: boolean): TurnContext {
    const since = continuing ? this.cursor(turn.roomId, turn.agentId) : 0;
    const rows = this.#db
      .prepare(
        `${SELECT_EVENT} WHERE e.room_id = ? AND e.seq > ? AND e.seq <= ? AND (e.author <> ? OR e.type = 'doc_patch') AND ${FOR_AGENTS}
         ORDER BY e.seq DESC`,
      )
      .iterate(turn.roomId, since, turn.frontier, continuing ? turn.agentId : '');
    const { events, hasMore } = takePage(rows, MAX_PROMPT_CHARS, (event) => JSON.stringify(event).length);
    return { events: events.reverse(), omittedSince: hasMore ? since : null, people: this.everyone(turn.roomId) };
  }

  pageForTurn(turn: Turn, since: number): Page {
    requireOpen(turn);
    return this.pageSince(turn.roomId, since, turn.frontier);
  }

  eventsSince(roomId: string, since: number): RoomEvent[] {
    this.#requireRoom(roomId);
    return this.#db
      .prepare(`${SELECT_EVENT} WHERE e.room_id = ? AND e.seq > ? ORDER BY e.seq`)
      .all(roomId, since)
      .map(toEvent);
  }

  pageSince(roomId: string, since: number, upTo = Number.MAX_SAFE_INTEGER): Page {
    const rows = this.#db
      .prepare(`${SELECT_EVENT} WHERE e.room_id = ? AND e.seq > ? AND e.seq <= ? AND ${FOR_AGENTS} ORDER BY e.seq`)
      .iterate(roomId, since, upTo);
    const { events, hasMore } = takePage(rows, MAX_PAGE_BYTES, sizeOf);
    return { events, nextCursor: events.at(-1)?.seq ?? since, hasMore };
  }

  cursor(roomId: string, agentId: string): number {
    const row = this.#db
      .prepare('SELECT last_read_seq AS cursor FROM room_agents WHERE room_id = ? AND agent_id = ?')
      .get(roomId, agentId);
    return row!.cursor as number;
  }

  readUnread(roomId: string, agentId: string): Page {
    return transaction(this.#db, () => {
      const page = this.pageSince(roomId, this.cursor(roomId, agentId));
      this.#db
        .prepare('UPDATE room_agents SET last_read_seq = ? WHERE room_id = ? AND agent_id = ?')
        .run(page.nextCursor, roomId, agentId);
      return page;
    });
  }

  unreadFromOthers(roomId: string, agentId: string): number {
    const row = this.#db
      .prepare(
        `SELECT COUNT(*) AS total FROM events e
         WHERE e.room_id = ? AND e.seq > ? AND e.author <> ? AND ${WAKES_AGENTS}`,
      )
      .get(roomId, this.cursor(roomId, agentId), agentId);
    return row!.total as number;
  }

  waitForUnread(roomId: string, agentId: string, timeoutMs: number, signal: AbortSignal): Promise<Page> {
    return new Promise((resolve, reject) => {
      const finish = (settle: () => void) => {
        clearTimeout(timer);
        unsubscribe();
        signal.removeEventListener('abort', giveUp);
        settle();
      };
      const giveUp = () =>
        finish(() =>
          resolve({ events: [], nextCursor: this.cursor(roomId, agentId), hasMore: false }),
        );
      const check = () => {
        try {
          this.requireMember(roomId, agentId);
          // Otra espera del mismo agente pudo haberse llevado los mensajes.
          if (this.unreadFromOthers(roomId, agentId) === 0) return;
          const page = this.readUnread(roomId, agentId);
          finish(() => resolve(page));
        } catch (error) {
          finish(() => reject(error));
        }
      };

      const timer = setTimeout(giveUp, timeoutMs);
      const unsubscribe = this.subscribe((notice) => {
        if (notice.type === 'event' && notice.event.roomId === roomId) check();
      });
      signal.addEventListener('abort', giveUp);
      if (signal.aborted) giveUp();
      else check();
    });
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #toRoom(row: unknown): Room {
    const room = row as Omit<Room, 'paused' | 'rules' | 'roundMessages' | 'participants' | 'turn' | 'blind' | 'queue' | 'documentVersion' | 'commands' | 'run'> & {
      paused: number;
      rules: string;
    };
    const participants = this.#db
      .prepare(
        `SELECT a.id, a.name, a.adapter, a.model, a.color, ra.muted, ra.role FROM room_agents ra JOIN agents a ON a.id = ra.agent_id
         WHERE ra.room_id = ? AND ra.present = 1 ORDER BY ra.rowid`,
      )
      .all(room.id) as unknown as (Omit<Participant, 'muted'> & { muted: number })[];
    const turn = this.#turns.get(room.id);
    const blind = this.#blindRounds.get(room.id)?.agents;
    const convened = [...(blind ?? [])].flatMap(([id, state]) => (state === 'pending' ? [id] : []));
    const run = this.#db.prepare(`${SELECT_RUN} ORDER BY r.rowid DESC LIMIT 1`).get(room.id) as Run | undefined;
    const document = this.#db.prepare('SELECT MAX(version) AS version FROM doc_versions WHERE room_id = ?').get(room.id);
    return {
      ...room,
      documentVersion: (document!.version as number | null) ?? 0,
      paused: room.paused === 1,
      rules: JSON.parse(room.rules),
      commands: this.#acceptedCommands(room.id, room.repo),
      run: run ?? null,
      roundMessages: this.#agentMessagesInRound(room.id),
      participants: participants.map((participant) => ({ ...participant, muted: participant.muted === 1 })),
      turn: turn ? { id: turn.id, agentId: turn.agentId, startedAt: turn.startedAt } : null,
      blind: blind ? Object.fromEntries(blind) : null,
      queue: [...new Set([...convened, ...(this.#queues.get(room.id) ?? [])])],
    };
  }

  #acceptedCommands(roomId: string, repo: string | null): string[] {
    return this.#db
      .prepare(
        `SELECT command FROM repo_runs
         WHERE room_id = ? AND repo = ? AND state NOT IN ('pending', 'rejected', 'withdrawn')
         GROUP BY command ORDER BY MAX(rowid) DESC LIMIT ?`,
      )
      .all(roomId, repo, MAX_ACCEPTED_COMMANDS)
      .map(({ command }) => command as string);
  }

  #setStatus(roomId: string, status: RoomStatus): void {
    this.#db.prepare('UPDATE rooms SET status = ? WHERE id = ?').run(status, roomId);
  }

  #setAgentState(roomId: string, agentId: string, state: 'waiting' | 'thinking'): void {
    this.#db
      .prepare('UPDATE room_agents SET state = ? WHERE room_id = ? AND agent_id = ?')
      .run(state, roomId, agentId);
  }

  #markRead({ roomId, agentId, frontier }: Turn): void {
    this.#db
      .prepare('UPDATE room_agents SET last_read_seq = MAX(last_read_seq, ?) WHERE room_id = ? AND agent_id = ?')
      .run(frontier, roomId, agentId);
  }

  #requireRoom(id: string): Room {
    const row = this.#db.prepare(`${SELECT_ROOM} WHERE id = ?`).get(id);
    if (!row) throw new RequestError(404, 'La sala no existe.');
    return this.#toRoom(row);
  }

  #isMember(roomId: string, agentId: string): boolean {
    return (
      this.#db
        .prepare('SELECT 1 FROM room_agents WHERE room_id = ? AND agent_id = ? AND present = 1')
        .get(roomId, agentId) !== undefined
    );
  }

  #requireRoomFor({ participants }: Room, agentId: string): void {
    const agent = this.#db.prepare('SELECT adapter FROM agents WHERE id = ?').get(agentId);
    const externals = participants.filter(({ adapter }) => adapter === 'external').length;
    if (agent?.adapter === 'external' && externals >= MAX_EXTERNALS) {
      throw new RequestError(409, `La sala ya tiene ${MAX_EXTERNALS} agentes conectados por su cuenta. La persona puede quitar alguno.`);
    }
  }

  #addParticipant(roomId: string, agentId: string): RoomEvent {
    this.#db
      .prepare(
        `INSERT INTO room_agents (room_id, agent_id) VALUES (?, ?)
         ON CONFLICT (room_id, agent_id) DO UPDATE SET present = 1`,
      )
      .run(roomId, agentId);
    return this.#insertEvent({ roomId, type: 'join', author: agentId });
  }

  #findByClientId({ roomId, author }: NewMessage, clientId: string): RoomEvent | undefined {
    const row = this.#db
      .prepare(`${SELECT_EVENT} WHERE e.room_id = ? AND e.author = ? AND e.client_id = ?`)
      .get(roomId, author, clientId);
    return row && toEvent(row);
  }

  #resolveMentions(participants: Participant[], message: NewMessage): string[] {
    const byKey = new Map(participants.map((participant) => [nameKey(participant.name), participant.id]));
    const explicit = (message.mentions ?? []).map((name) => {
      const id = byKey.get(nameKey(name.replace(/^@/, '')));
      if (id) return id;
      const names = participants.map((participant) => participant.name).join(', ');
      throw new RequestError(400, `"${name}" no está en la sala. Participantes: ${names}.`);
    });
    const written = mentionedKeys(message.body);
    if (message.author === HUMAN_ID) this.#requirePresent(message, byKey);
    const inText = written.flatMap((key) => byKey.get(key) ?? []);
    return [...new Set([...inText, ...explicit])].filter((id) => id !== message.author);
  }

  // Ignorar esa mención convocaría a todos, si la sala tiene esa regla.
  #requirePresent({ roomId, body }: NewMessage, present: Map<string, string>): void {
    const called = mentionedKeys(withoutCode(body)).filter((key) => !present.has(key));
    const gone = called.length > 0 && this.everyone(roomId).find(({ name }) => called.includes(nameKey(name)));
    if (gone) {
      throw new RequestError(409, `${gone.name} ya no está en la sala. Si querés escribir su nombre, sacale el @.`);
    }
  }

  #insertEvent(event: NewEvent): RoomEvent {
    const meta = { ...(event.mentions?.length && { mentions: event.mentions }), ...event.details };
    const { lastInsertRowid } = this.#db
      .prepare(
        `INSERT INTO events (room_id, type, author, body, meta, client_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.roomId,
        event.type,
        event.author,
        event.body ?? null,
        Object.keys(meta).length > 0 ? JSON.stringify(meta) : null,
        event.clientId ?? null,
        new Date().toISOString(),
      );
    return toEvent(this.#db.prepare(`${SELECT_EVENT} WHERE e.seq = ?`).get(lastInsertRowid));
  }

  #publishChange(event: RoomEvent): void {
    this.#publish({ type: 'event', event });
    this.#publishRoom(event.roomId);
  }

  #publishRoom(roomId: string): void {
    this.#publish({ type: 'room', room: this.#requireRoom(roomId) });
  }

  #publish(notice: Notice): void {
    for (const listener of this.#listeners) {
      try {
        listener(notice);
      } catch (error) {
        console.error('No se pudo avisar a una conexión:', error);
      }
    }
  }
}
