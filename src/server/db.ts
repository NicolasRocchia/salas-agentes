import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ORIGINAL } from '../shared/texts/index.ts';

export const HUMAN_ID = 'human';
export const SYSTEM_ID = 'system';

const BUSY_TIMEOUT_MS = 2000;

type Migration = string | ((existing: boolean) => string);

const MIGRATIONS: Migration[] = [
  `
  CREATE TABLE rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'idle',
    rules TEXT NOT NULL,
    workdir TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    adapter TEXT NOT NULL,
    token_hash TEXT,
    color TEXT
  );

  CREATE TABLE room_agents (
    room_id TEXT NOT NULL REFERENCES rooms(id),
    agent_id TEXT NOT NULL REFERENCES agents(id),
    session_id TEXT,
    state TEXT NOT NULL DEFAULT 'waiting',
    last_read_seq INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (room_id, agent_id)
  );

  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL REFERENCES rooms(id),
    type TEXT NOT NULL,
    author TEXT NOT NULL REFERENCES agents(id),
    body TEXT,
    meta TEXT,
    client_id TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (room_id, author, client_id)
  );

  CREATE INDEX events_by_room ON events (room_id, seq);

  CREATE TRIGGER events_no_update BEFORE UPDATE ON events
  BEGIN SELECT RAISE(ABORT, 'events es un registro que solo crece'); END;

  CREATE TRIGGER events_no_delete BEFORE DELETE ON events
  BEGIN SELECT RAISE(ABORT, 'events es un registro que solo crece'); END;

  INSERT INTO agents (id, name, adapter, color) VALUES
    ('${HUMAN_ID}', 'Nico', 'human', '#e6e8eb'),
    ('${SYSTEM_ID}', 'Sistema', 'system', NULL);
  `,
  `
  ALTER TABLE agents ADD COLUMN model TEXT;
  UPDATE rooms SET rules = replace(rules, '"turnTimeoutMs"', '"inactivityTimeoutMs"');
  `,
  `
  ALTER TABLE rooms ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE room_agents ADD COLUMN muted INTEGER NOT NULL DEFAULT 0;
  UPDATE rooms SET status = 'limit' WHERE status = 'paused';
  UPDATE rooms SET rules = json_remove(rules, '$.inactivityTimeoutMs');
  `,
  // Las sesiones ya empezadas conservan instrucciones anteriores al documento: se empiezan otras.
  `
  CREATE TABLE doc_versions (
    room_id TEXT NOT NULL REFERENCES rooms(id),
    version INTEGER NOT NULL,
    content TEXT NOT NULL,
    marks TEXT NOT NULL,
    section TEXT,
    author TEXT NOT NULL REFERENCES agents(id),
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (room_id, version)
  );

  CREATE TRIGGER doc_versions_no_update BEFORE UPDATE ON doc_versions
  BEGIN SELECT RAISE(ABORT, 'doc_versions es un registro que solo crece'); END;

  CREATE TRIGGER doc_versions_no_delete BEFORE DELETE ON doc_versions
  BEGIN SELECT RAISE(ABORT, 'doc_versions es un registro que solo crece'); END;

  CREATE TABLE doc_files (
    room_id TEXT PRIMARY KEY REFERENCES rooms(id),
    version INTEGER NOT NULL,
    fingerprint TEXT NOT NULL
  );

  UPDATE room_agents SET session_id = NULL;
  `,
  `
  ALTER TABLE rooms ADD COLUMN repo TEXT;
  `,
  `
  ALTER TABLE room_agents ADD COLUMN role TEXT;
  `,
  `
  ALTER TABLE rooms ADD COLUMN repo_mode TEXT NOT NULL DEFAULT 'read';
  ALTER TABLE rooms ADD COLUMN repo_version INTEGER NOT NULL DEFAULT 0;

  CREATE TABLE repo_changes (
    room_id TEXT NOT NULL REFERENCES rooms(id),
    path_key TEXT NOT NULL,
    path TEXT NOT NULL,
    base BLOB,
    content BLOB,
    authors TEXT NOT NULL,
    reason TEXT NOT NULL,
    PRIMARY KEY (room_id, path_key)
  );

  CREATE TABLE repo_publications (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id),
    state TEXT NOT NULL,
    plan TEXT NOT NULL
  );
  `,
  // Las sesiones ya empezadas creen que cualquiera puede editar: se empiezan otras.
  `
  UPDATE room_agents SET session_id = NULL WHERE room_id IN (SELECT id FROM rooms WHERE repo_mode = 'edit');
  ALTER TABLE rooms DROP COLUMN repo_mode;
  ALTER TABLE rooms ADD COLUMN editor TEXT REFERENCES agents(id);
  ALTER TABLE rooms ADD COLUMN commands TEXT NOT NULL DEFAULT '[]';

  CREATE TABLE repo_runs (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id),
    command TEXT NOT NULL,
    state TEXT NOT NULL,
    requested_by TEXT NOT NULL REFERENCES agents(id),
    reason TEXT,
    repo_version INTEGER NOT NULL,
    exit_code INTEGER,
    output TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );

  CREATE INDEX repo_runs_by_room ON repo_runs (room_id);
  `,
  `
  ALTER TABLE rooms DROP COLUMN commands;
  ALTER TABLE repo_runs ADD COLUMN repo TEXT;
  UPDATE repo_runs SET state = 'withdrawn' WHERE state = 'pending';
  `,
  `
  ALTER TABLE room_agents ADD COLUMN present INTEGER NOT NULL DEFAULT 1;
  `,
  `
  ALTER TABLE room_agents ADD COLUMN reads_repo INTEGER NOT NULL DEFAULT 0;
  `,
  `
  CREATE TABLE attachments (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id),
    uploaded_by TEXT NOT NULL REFERENCES agents(id),
    mime TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    data BLOB NOT NULL,
    event_seq INTEGER REFERENCES events(seq),
    created_at TEXT NOT NULL
  );

  CREATE INDEX attachments_by_room ON attachments (room_id, event_seq);
  `,
  `
  ALTER TABLE rooms ADD COLUMN commit_message TEXT;
  ALTER TABLE rooms ADD COLUMN commit_by TEXT REFERENCES agents(id);
  ALTER TABLE rooms ADD COLUMN commit_version INTEGER;

  CREATE TABLE repo_commits (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id),
    repo TEXT NOT NULL,
    head TEXT NOT NULL,
    message TEXT NOT NULL
  );
  `,
  `
  ALTER TABLE agents ADD COLUMN guest_room TEXT REFERENCES rooms(id);
  `,
  `
  ALTER TABLE agents ADD COLUMN guest_convenes INTEGER NOT NULL DEFAULT 0;
  `,
  `
  ALTER TABLE rooms ADD COLUMN meta INTEGER NOT NULL DEFAULT 0;
  `,
  `
  CREATE TABLE metasala_links (
    room_id TEXT PRIMARY KEY REFERENCES rooms(id),
    role TEXT NOT NULL,
    link_id TEXT NOT NULL REFERENCES agents(id),
    meta_room TEXT NOT NULL,
    voice_id TEXT REFERENCES agents(id),
    url TEXT,
    token TEXT,
    lowered INTEGER NOT NULL DEFAULT 0,
    raised INTEGER NOT NULL DEFAULT 0,
    caught_up INTEGER NOT NULL DEFAULT 0
  );
  `,
  `
  ALTER TABLE rooms ADD COLUMN spokesperson TEXT REFERENCES agents(id);
  `,
  `
  ALTER TABLE metasala_links ADD COLUMN remote_voice TEXT;
  `,
  // Lo que una base ya guardó está en el idioma original. Una nueva nace sin idioma: se elige al abrirla por primera vez.
  (existing) => `
  CREATE TABLE settings (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) WITHOUT ROWID;
  ${existing ? `INSERT INTO settings (name, value) VALUES ('language', '${ORIGINAL}');` : ''}
  `,
];

// work es síncrono: con una promesa, el COMMIT llegaría antes de que termine.
export function transaction<T>(db: DatabaseSync, work: () => T extends Promise<unknown> ? never : T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function schemaVersion(db: DatabaseSync): number {
  return Number(db.prepare('PRAGMA user_version').get()?.user_version);
}

export interface VersionHelp {
  update: string;
  previous: string;
}

export const REPO_HELP: VersionHelp = {
  update: 'Actualizá con git pull y npm install',
  previous: 'volvé a la versión anterior del código',
};

export const INSTALLED_HELP: VersionHelp = {
  update: 'Instalá la versión nueva de Salas',
  previous: 'instalá la versión anterior de Salas',
};

export function openDatabase(path: string, help: VersionHelp = REPO_HELP): DatabaseSync {
  const db = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS });
  // Sin recursive_triggers, INSERT OR REPLACE borra eventos sin disparar events_no_delete.
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA recursive_triggers = ON;
  `);

  const backups = join(dirname(path), 'respaldos');
  const current = schemaVersion(db);
  if (current > MIGRATIONS.length) {
    db.close();
    throw new Error(
      `La base fue creada por una versión más nueva de salas-agentes. ${help.update}, o usá un respaldo de ${backups}.`,
    );
  }
  if (current === MIGRATIONS.length) return db;

  let saved: string | undefined;
  if (current > 0) {
    try {
      saved = backUp(db, backups, current);
    } catch (error) {
      db.close();
      throw new Error(`No se pudo respaldar la base antes de actualizarla, así que quedó como estaba: ${messageOf(error)}`, {
        cause: error,
      });
    }
  }
  const existing = current > 0;
  const pending = MIGRATIONS.slice(current).map((migration) => (typeof migration === 'string' ? migration : migration(existing)));
  let migrated: boolean;
  try {
    // En una sola transacción: una base nueva que quedara a medias pasaría, al reabrirla, por la de una versión anterior.
    migrated = transaction(db, () => {
      // Otro proceso pudo migrarla mientras este la respaldaba o esperaba para escribir.
      if (schemaVersion(db) !== current) return false;
      db.exec([...pending, `PRAGMA user_version = ${MIGRATIONS.length}`].join(';\n'));
      return true;
    });
  } catch (error) {
    db.close();
    if (!saved) throw error;
    throw new Error(
      `No se pudo actualizar la base: ${messageOf(error)}. Quedó un respaldo de antes en ${saved}. Para volver: cerrá Salas, ${help.previous}, reemplazá ${path} por el respaldo y borrá los archivos -wal y -shm que estén al lado.`,
      { cause: error },
    );
  }
  if (migrated) return db;
  db.close();
  return openDatabase(path, help);
}

function backUp(db: DatabaseSync, dir: string, version: number): string {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(dir, `salas-v${version}-${stamp}.db`);
  db.prepare('VACUUM INTO ?').run(file);
  return file;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
