import { randomUUID } from 'node:crypto';
import { mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { EventType, Room, RoomEvent } from '../shared/types.ts';
import { HUMAN_ID, transaction } from './db.ts';

export class RoomNotFoundError extends Error {
  constructor() {
    super('La sala no existe.');
  }
}

export class ClientIdConflictError extends Error {
  constructor() {
    super('Ese client_id ya se usó con otro mensaje.');
  }
}

export type Notice = { type: 'room'; room: Room } | { type: 'event'; event: RoomEvent };
type Listener = (notice: Notice) => void;

interface NewEvent {
  roomId: string;
  type: EventType;
  author: string;
  body?: string;
  clientId?: string;
}

const DEFAULT_RULES = {
  responders: 'mentioned',
  maxAgentMessagesPerRound: 6,
  turnTimeoutMs: 5 * 60 * 1000,
};

const SELECT_ROOM = 'SELECT id, name, status, created_at AS createdAt FROM rooms';
const SELECT_EVENT = `
  SELECT e.seq, e.room_id AS roomId, e.type, e.author, a.name AS authorName, e.body,
         e.created_at AS createdAt
  FROM events e JOIN agents a ON a.id = e.author`;

export class Rooms {
  readonly #db: DatabaseSync;
  readonly #workdirRoot: string;
  readonly #listeners = new Set<Listener>();

  constructor(db: DatabaseSync, workdirRoot: string) {
    this.#db = db;
    this.#workdirRoot = workdirRoot;
  }

  list(): Room[] {
    return this.#db.prepare(`${SELECT_ROOM} ORDER BY rowid`).all() as unknown as Room[];
  }

  create(name: string): Room {
    const id = randomUUID();
    const workdir = join(this.#workdirRoot, id);
    mkdirSync(workdir, { recursive: true });

    let created: { room: Room; event: RoomEvent };
    try {
      created = transaction(this.#db, () => {
        this.#db
          .prepare('INSERT INTO rooms (id, name, rules, workdir, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(id, name, JSON.stringify(DEFAULT_RULES), workdir, new Date().toISOString());
        this.#db
          .prepare('INSERT INTO room_agents (room_id, agent_id) VALUES (?, ?)')
          .run(id, HUMAN_ID);
        const event = this.#insertEvent({ roomId: id, type: 'join', author: HUMAN_ID });
        return { room: this.#requireRoom(id), event };
      });
    } catch (error) {
      rmdirSync(workdir);
      throw error;
    }

    this.#publish({ type: 'room', room: created.room });
    this.#publish({ type: 'event', event: created.event });
    return created.room;
  }

  postMessage(message: { roomId: string; author: string; body: string; clientId: string }): {
    event: RoomEvent;
    created: boolean;
  } {
    const result = transaction(this.#db, () => {
      this.#requireRoom(message.roomId);
      const previous = this.#db
        .prepare(`${SELECT_EVENT} WHERE e.room_id = ? AND e.author = ? AND e.client_id = ?`)
        .get(message.roomId, message.author, message.clientId) as unknown as RoomEvent | undefined;
      if (!previous) return { event: this.#insertEvent({ ...message, type: 'message' }), created: true };
      if (previous.body !== message.body) throw new ClientIdConflictError();
      return { event: previous, created: false };
    });

    if (result.created) this.#publish({ type: 'event', event: result.event });
    return result;
  }

  eventsSince(roomId: string, since: number): RoomEvent[] {
    this.#requireRoom(roomId);
    return this.#db
      .prepare(`${SELECT_EVENT} WHERE e.room_id = ? AND e.seq > ? ORDER BY e.seq`)
      .all(roomId, since) as unknown as RoomEvent[];
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #requireRoom(id: string): Room {
    const room = this.#db.prepare(`${SELECT_ROOM} WHERE id = ?`).get(id);
    if (!room) throw new RoomNotFoundError();
    return room as unknown as Room;
  }

  #insertEvent(event: NewEvent): RoomEvent {
    const { lastInsertRowid } = this.#db
      .prepare(
        'INSERT INTO events (room_id, type, author, body, client_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        event.roomId,
        event.type,
        event.author,
        event.body ?? null,
        event.clientId ?? null,
        new Date().toISOString(),
      );
    return this.#db
      .prepare(`${SELECT_EVENT} WHERE e.seq = ?`)
      .get(lastInsertRowid) as unknown as RoomEvent;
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
