import { randomUUID } from 'node:crypto';
import { mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { EventType, Participant, Room, RoomEvent } from '../shared/types.ts';
import { HUMAN_ID, transaction } from './db.ts';
import { RequestError } from './errors.ts';
import { mentionedKeys, nameKey } from './names.ts';

export type Notice = { type: 'room'; room: Room } | { type: 'event'; event: RoomEvent };
type Listener = (notice: Notice) => void;

export interface RoomRules {
  responders: 'mentioned';
  maxAgentMessagesPerRound: number;
  turnTimeoutMs: number;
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

interface NewEvent {
  roomId: string;
  type: EventType;
  author: string;
  body?: string;
  clientId?: string;
  mentions?: string[];
}

const PAGE_MAX_CHARS = 40_000;

const DEFAULT_RULES: RoomRules = {
  responders: 'mentioned',
  maxAgentMessagesPerRound: 6,
  turnTimeoutMs: 5 * 60 * 1000,
};

const SELECT_ROOM = 'SELECT id, name, status, created_at AS createdAt FROM rooms';
const SELECT_EVENT = `
  SELECT e.seq, e.room_id AS roomId, e.type, e.author, a.name AS authorName,
         a.color AS authorColor, e.body, e.meta, e.created_at AS createdAt
  FROM events e JOIN agents a ON a.id = e.author`;

type EventRow = Omit<RoomEvent, 'mentions'> & { meta: string | null };

function toEvent(row: unknown): RoomEvent {
  const { meta, ...event } = row as EventRow;
  return { ...event, mentions: meta ? JSON.parse(meta).mentions ?? [] : [] };
}

export class Rooms {
  readonly #db: DatabaseSync;
  readonly #workdirRoot: string;
  readonly #listeners = new Set<Listener>();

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
    if (!event) return;
    this.#publish({ type: 'room', room: this.#requireRoom(roomId) });
    this.#publish({ type: 'event', event });
  }

  requireMember(roomId: string, agentId: string): void {
    if (!this.#isMember(roomId, agentId)) {
      throw new RequestError(403, 'Todavía no entraste a esa sala. Usá room_join primero.');
    }
  }

  postMessage(message: NewMessage): { event: RoomEvent; created: boolean } {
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
      return { event: this.#insertEvent({ ...message, mentions, type: 'message' }), created: true };
    });

    if (result.created) this.#publish({ type: 'event', event: result.event });
    return result;
  }

  eventsSince(roomId: string, since: number): RoomEvent[] {
    this.#requireRoom(roomId);
    return this.#db
      .prepare(`${SELECT_EVENT} WHERE e.room_id = ? AND e.seq > ? ORDER BY e.seq`)
      .all(roomId, since)
      .map(toEvent);
  }

  pageSince(roomId: string, since: number): Page {
    const rows = this.#db
      .prepare(`${SELECT_EVENT} WHERE e.room_id = ? AND e.seq > ? ORDER BY e.seq`)
      .iterate(roomId, since);
    const events: RoomEvent[] = [];
    let size = 0;
    let hasMore = false;
    for (const row of rows) {
      const event = toEvent(row);
      size += JSON.stringify(event).length;
      // Un evento que solo no entra igual se entrega: si no, la lectura no avanzaría nunca.
      if (events.length > 0 && size > PAGE_MAX_CHARS) {
        hasMore = true;
        break;
      }
      events.push(event);
    }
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
      .prepare('SELECT COUNT(*) AS total FROM events WHERE room_id = ? AND seq > ? AND author <> ?')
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
    const room = row as Omit<Room, 'participants'>;
    const participants = this.#db
      .prepare(
        `SELECT a.id, a.name, a.adapter FROM room_agents ra JOIN agents a ON a.id = ra.agent_id
         WHERE ra.room_id = ? ORDER BY ra.rowid`,
      )
      .all(room.id) as unknown as Participant[];
    return { ...room, participants };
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
        event.mentions?.length ? JSON.stringify({ mentions: event.mentions }) : null,
        event.clientId ?? null,
        new Date().toISOString(),
      );
    return toEvent(this.#db.prepare(`${SELECT_EVENT} WHERE e.seq = ?`).get(lastInsertRowid));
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
