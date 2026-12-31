import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { openDatabase } from '../src/server/db.ts';
import { setLanguage } from '../src/shared/texts/index.ts';
import { onEnd, openRooms, tempDir, until } from './helpers.ts';

function versionOf(path: string): number {
  const db = new DatabaseSync(path);
  try {
    return Number(db.prepare('PRAGMA user_version').get()?.user_version);
  } finally {
    db.close();
  }
}

function oldBase(dir: string, keepLast = false): { latest: number; roomId: string } {
  const { db, rooms } = openRooms(dir);
  const roomId = rooms.create('Pruebas').id;
  const latest = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if (!keepLast) db.exec('DROP TABLE settings');
  db.exec(`PRAGMA user_version = ${latest - 1}`);
  db.close();
  return { latest, roomId };
}

test('una base nueva o al día no deja respaldo', (t) => {
  const dir = tempDir(t);
  openDatabase(join(dir, 'salas.db')).close();
  const db = openDatabase(join(dir, 'salas.db'));
  onEnd(t, () => db.close());
  assert.equal(existsSync(join(dir, 'respaldos')), false);
});

test('si la creación de una base nueva se corta, no queda a medias: al reabrirla sigue siendo nueva', (t) => {
  const dir = tempDir(t);
  const path = join(dir, 'salas.db');
  const tablesIn = (db: DatabaseSync) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(({ name }) => name);
  const inTheWay = new DatabaseSync(path);
  inTheWay.exec('CREATE TABLE settings (estorbo)');
  inTheWay.close();

  assert.throws(() => openDatabase(path), /table settings already exists/);
  const cut = new DatabaseSync(path);
  assert.deepEqual([Number(cut.prepare('PRAGMA user_version').get()?.user_version), tablesIn(cut)], [0, ['settings']]);
  cut.exec('DROP TABLE settings');
  cut.close();

  const db = openDatabase(path);
  onEnd(t, () => db.close());
  assert.ok(tablesIn(db).includes('rooms'));
  assert.deepEqual(db.prepare('SELECT name FROM settings').all(), []);
  assert.equal(existsSync(join(dir, 'respaldos')), false);
});

test('antes de migrar una base con datos deja un respaldo que abre la versión anterior', (t) => {
  const dir = tempDir(t);
  const { latest, roomId } = oldBase(dir);

  const db = openDatabase(join(dir, 'salas.db'));
  onEnd(t, () => db.close());
  assert.equal(Number(db.prepare('PRAGMA user_version').get()?.user_version), latest);

  const files = readdirSync(join(dir, 'respaldos'));
  assert.equal(files.length, 1);
  assert.match(files[0]!, new RegExp(`^salas-v${latest - 1}-.+\\.db$`));
  const saved = new DatabaseSync(join(dir, 'respaldos', files[0]!));
  onEnd(t, () => saved.close());
  assert.equal(Number(saved.prepare('PRAGMA user_version').get()?.user_version), latest - 1);
  assert.deepEqual(saved.prepare('SELECT id FROM rooms').all().map((row) => row.id), [roomId]);
});

test('si no se puede respaldar, no migra', (t) => {
  const dir = tempDir(t);
  const { latest } = oldBase(dir);
  writeFileSync(join(dir, 'respaldos'), 'ocupa el lugar de la carpeta');

  assert.throws(() => openDatabase(join(dir, 'salas.db')), /No se pudo respaldar la base.+quedó como estaba/);
  assert.equal(versionOf(join(dir, 'salas.db')), latest - 1);
});

test('si una migración falla, la base queda como estaba, y el error dice dónde está el respaldo y cómo volver', (t) => {
  const dir = tempDir(t);
  const path = join(dir, 'salas.db');
  const { latest } = oldBase(dir, true);
  // Quedan dos por correr: la primera pasa y la segunda choca con la tabla que ya está.
  const earlier = new DatabaseSync(path);
  earlier.exec(`ALTER TABLE metasala_links DROP COLUMN remote_voice; PRAGMA user_version = ${latest - 2}`);
  earlier.close();

  assert.throws(() => openDatabase(path), (error: Error) => {
    const [file] = readdirSync(join(dir, 'respaldos'));
    assert.ok(file);
    assert.ok(error.message.includes(join(dir, 'respaldos', file)));
    assert.match(error.message, /No se pudo actualizar la base.+versión anterior del código.+-wal y -shm/);
    return true;
  });
  const kept = new DatabaseSync(path);
  onEnd(t, () => kept.close());
  assert.equal(Number(kept.prepare('PRAGMA user_version').get()?.user_version), latest - 2);
  assert.deepEqual(kept.prepare("SELECT name FROM pragma_table_info('metasala_links') WHERE name = 'remote_voice'").all(), []);
});

function openedApart(path: string): Promise<string> {
  const worker = new Worker(
    `const { parentPort, workerData } = require('node:worker_threads');
     import(workerData.module)
       .then(({ openDatabase }) => openDatabase(workerData.path).close())
       .then(() => 'abierta', (error) => error.message)
       .then((said) => parentPort.postMessage(said));`,
    { eval: true, workerData: { module: pathToFileURL(join(import.meta.dirname, '../src/server/db.ts')).href, path } },
  );
  return new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
  });
}

test('si otro proceso migra la base mientras este la respalda, no la migra otra vez, y si quedó más nueva no la abre', async (t) => {
  for (const [beyond, said] of [[0, /^abierta$/], [1, /más nueva/]] as const) {
    const dir = tempDir(t);
    const path = join(dir, 'salas.db');
    const { latest } = oldBase(dir);
    const ahead = new DatabaseSync(path);
    onEnd(t, () => ahead.isOpen && ahead.close());
    ahead.exec('BEGIN IMMEDIATE');
    const apart = openedApart(path);
    // Con el respaldo hecho, el otro ya leyó la versión anterior y espera para escribir.
    await until(() => existsSync(join(dir, 'respaldos')) && readdirSync(join(dir, 'respaldos')).length === 1);
    ahead.exec(`CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID; PRAGMA user_version = ${latest + beyond}; COMMIT`);
    ahead.close();

    assert.match(await apart, said);
    assert.equal(versionOf(path), latest + beyond);
  }
});

test('una base más nueva no se abre, y el error dice qué hacer', (t) => {
  const dir = tempDir(t);
  const { db } = openRooms(dir);
  db.exec('PRAGMA user_version = 99');
  db.close();
  assert.throws(() => openDatabase(join(dir, 'salas.db')), /más nueva.+git pull y npm install.+respaldos/);
});

test('instalada, los errores hablan de instalar otra versión y no de git', (t) => {
  const newer = tempDir(t);
  const opened = openRooms(newer);
  opened.db.exec('PRAGMA user_version = 99');
  opened.db.close();
  assert.throws(() => openDatabase(join(newer, 'salas.db'), 'installed'), (error: Error) => {
    assert.match(error.message, /Instalá la versión nueva de Salas/);
    assert.doesNotMatch(error.message, /git pull/);
    return true;
  });

  const failing = tempDir(t);
  oldBase(failing, true);
  assert.throws(() => openDatabase(join(failing, 'salas.db'), 'installed'), (error: Error) => {
    assert.match(error.message, /instalá la versión anterior de Salas/);
    assert.doesNotMatch(error.message, /versión anterior del código/);
    return true;
  });
});

test('con la instalación en inglés, lo que no deja abrir la base se dice en inglés', (t) => {
  t.after(() => setLanguage('es'));
  const newer = tempDir(t);
  const opened = openRooms(newer);
  opened.db.exec('PRAGMA user_version = 99');
  opened.db.close();
  const failing = tempDir(t);
  oldBase(failing, true);

  setLanguage('en');
  assert.throws(() => openDatabase(join(newer, 'salas.db')), /newer version.+Update with git pull and npm install.+respaldos/);
  assert.throws(() => openDatabase(join(newer, 'salas.db'), 'installed'), /Install the new version of Salas/);
  assert.throws(() => openDatabase(join(failing, 'salas.db'), 'installed'), /couldn't be updated.+install the previous version of Salas.+-wal and -shm/);
});
