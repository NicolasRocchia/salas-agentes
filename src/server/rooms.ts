import { randomUUID } from 'node:crypto';
import { mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { EventType, Participant, Room, RoomEvent, RoomStatus } from '../shared/types.ts';
import { HUMAN_ID, SYSTEM_ID, transaction } from './db.ts';
import { RequestError } from './errors.ts';
import { mentionedKeys, nameKey } from './names.ts';

export type Notice = { type: 'room'; room: Room } | { type: 'event'; event: RoomEvent };
type Listener = (notice: Notice) => void;

export interface RoomRules {
  responders: 'mentioned';
  maxAgentMessagesPerRound: number;
  inactivityTimeoutMs: number;
}

export interface Turn {
  readonly id: string;
  readonly roomId: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly startedAt: string;
  // Último evento que el agente puede ver: lo posterior queda para su próximo turno.
  readonly frontier: number;
  open: boolean;
  answered: boolean;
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
}

type TurnReply = Pick<NewMessage, 'body' | 'mentions'>;

interface NewEvent {
  roomId: string;
  type: EventType;
  author: string;
  body?: string;
  clientId?: string;
  mentions?: string[];
  details?: Record<string, unknown>;
}

const PAGE_MAX_CHARS = 40_000;

const DEFAULT_RULES: RoomRules = {
  responders: 'mentioned',
  maxAgentMessagesPerRound: 6,
  inactivityTimeoutMs: 5 * 60 * 1000,
};

const SELECT_ROOM = 'SELECT id, name, status, created_at AS createdAt FROM rooms';
const SELECT_EVENT = `
  SELECT e.seq, e.room_id AS roomId, e.type, e.author, a.name AS authorName,
         a.color AS authorColor, e.body, e.meta, e.created_at AS createdAt
  FROM events e JOIN agents a ON a.id = e.author`;

const FOR_AGENTS = `e.type NOT IN ('turn_start', 'turn_end', 'error')`;

type EventRow = Omit<RoomEvent, 'mentions'> & { meta: string | null };

function toEvent(row: unknown): RoomEvent {
  const { meta, ...event } = row as EventRow;
  return { ...event, mentions: meta ? JSON.parse(meta).mentions ?? [] : [] };
}

function takePage(rows: Iterable<unknown>): { events: RoomEvent[]; hasMore: boolean } {
  const events: RoomEvent[] = [];
  let size = 0;
  for (const row of rows) {
    const event = toEvent(row);
    size += JSON.stringify(event).length;
    // Un evento que solo no entra igual se entrega: si no, la lectura no avanzaría nunca.
    if (events.length > 0 && size > PAGE_MAX_CHARS) return { events, hasMore: true };
    events.push(event);
  }
  return { events, hasMore: false };
}

function requireOpen(turn: Turn): void {
  if (!turn.open) throw new RequestError(409, 'Tu turno ya terminó.');
}

export class Rooms {
  readonly #db: DatabaseSync;
  readonly #workdirRoot: string;
  readonly #listeners = new Set<Listener>();
  readonly #turns = new Map<string, Turn>();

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

  rules(roomId: string): RoomRules {
    const row = this.#db.prepare('SELECT rules FROM rooms WHERE id = ?').get(roomId);
    return JSON.parse(row!.rules as string);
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

  join(roomId: string, agentId: string): void {
    const event = transaction(this.#db, () => {
      this.#requireRoom(roomId);
      return this.#isMember(roomId, agentId) ? null : this.#addParticipant(roomId, agentId);
    });
    this.#publishRoom(roomId);
    if (event) this.#publish({ type: 'event', event });
  }

  requireMember(roomId: string, agentId: string): void {
    if (!this.#isMember(roomId, agentId)) {
      throw new RequestError(403, 'Todavía no entraste a esa sala. Usá room_join primero.');
    }
  }

  postMessage(message: NewMessage): { event: RoomEvent; created: boolean } {
    let resumed = false;
    const result = transaction(this.#db, () => {
      const room = this.#requireRoom(message.roomId);
      const previous = message.clientId && this.#findByClientId(message, message.clientId);
      if (previous) {
        if (previous.body !== message.body) {
          throw new RequestError(409, 'Ese client_id ya se usó con otro mensaje.');
        }
        return { event: previous, created: false };
      }
      const mentions = this.#resolveMentions(room.participants, message);
      if (message.author === HUMAN_ID && (room.status === 'paused' || room.status === 'stopped')) {
        this.#setStatus(room.id, 'idle');
        resumed = true;
      }
      return { event: this.#insertEvent({ ...message, mentions, type: 'message' }), created: true };
    });

    if (resumed) this.#publishRoom(message.roomId);
    if (result.created) this.#publish({ type: 'event', event: result.event });
    return result;
  }

  startTurn(roomId: string, agentId: string): Turn {
    const id = randomUUID();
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
        frontier: last!.seq as number,
        open: true,
        answered: false,
      };
      return { turn, event };
    });
    this.#turns.set(roomId, turn);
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
      const mentions = this.#resolveMentions(this.#requireRoom(turn.roomId).participants, message);
      const event = this.#insertEvent({ ...message, mentions, type: 'message', details: { turnId: turn.id } });
      this.#markRead(turn);
      return { event, created: true };
    });
    turn.answered = true;
    if (created) this.#publish({ type: 'event', event });
    return event;
  }

  finishTurn(turn: Turn, end: TurnEnd): void {
    turn.open = false;
    const events = transaction(this.#db, () => {
      const system = { roomId: turn.roomId, author: SYSTEM_ID };
      const events = end.error ? [this.#insertEvent({ ...system, type: 'error', body: end.error })] : [];
      events.push(
        this.#insertEvent({
          ...system,
          type: 'turn_end',
          ...(end.note && { body: end.note }),
          details: { turnId: turn.id, agent: turn.agentId, ...end.details },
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
        this.#setStatus(roomId, 'idle');
      }
    });
  }

  halt(roomId: string, status: 'paused' | 'stopped', reason?: string): void {
    const event = transaction(this.#db, () => {
      this.#setStatus(roomId, status);
      return reason ? this.#insertEvent({ roomId, type: 'pause', author: SYSTEM_ID, body: reason }) : null;
    });
    this.#publishRoom(roomId);
    if (event) this.#publish({ type: 'event', event });
  }

  agentMessagesInRound(roomId: string): number {
    const row = this.#db
      .prepare(
        `SELECT COUNT(*) AS total FROM events WHERE room_id = ? AND type = 'message' AND seq >
           (SELECT COALESCE(MAX(seq), 0) FROM events WHERE room_id = ? AND type = 'message' AND author = ?)`,
      )
      .get(roomId, roomId, HUMAN_ID);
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
        `${SELECT_EVENT} WHERE e.room_id = ? AND e.seq > ? AND e.seq <= ? AND e.author <> ? AND ${FOR_AGENTS}
         ORDER BY e.seq DESC`,
      )
      .iterate(turn.roomId, since, turn.frontier, continuing ? turn.agentId : '');
    const { events, hasMore } = takePage(rows);
    return { events: events.reverse(), omittedSince: hasMore ? since : null };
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
    const { events, hasMore } = takePage(rows);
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
         WHERE e.room_id = ? AND e.seq > ? AND e.author <> ? AND ${FOR_AGENTS}`,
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
    const room = row as Omit<Room, 'participants' | 'turn'>;
    const participants = this.#db
      .prepare(
        `SELECT a.id, a.name, a.adapter, a.model FROM room_agents ra JOIN agents a ON a.id = ra.agent_id
         WHERE ra.room_id = ? ORDER BY ra.rowid`,
      )
      .all(room.id) as unknown as Participant[];
    const turn = this.#turns.get(room.id);
    return {
      ...room,
      participants,
      turn: turn ? { agentId: turn.agentId, startedAt: turn.startedAt } : null,
    };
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
        .prepare('SELECT 1 FROM room_agents WHERE room_id = ? AND agent_id = ?')
        .get(roomId, agentId) !== undefined
    );
  }

  #addParticipant(roomId: string, agentId: string): RoomEvent {
    this.#db.prepare('INSERT INTO room_agents (room_id, agent_id) VALUES (?, ?)').run(roomId, agentId);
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
    const inText = mentionedKeys(message.body).flatMap((key) => byKey.get(key) ?? []);
    return [...new Set([...inText, ...explicit])].filter((id) => id !== message.author);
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
