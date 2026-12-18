import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { INSTALLED_HELP, openDatabase } from '../src/server/db.ts';
import { onEnd, openRooms, tempDir } from './helpers.ts';

function versionOf(path: string): number {
  const db = new DatabaseSync(path);
  try {
    return Number(db.prepare('PRAGMA user_version').get()?.user_version);
  } finally {
    db.close();
  }
}

function oldBase(dir: string, keepLastTable = false): { latest: number; roomId: string } {
  const { db, rooms } = openRooms(dir);
  const roomId = rooms.create('Pruebas').id;
  const latest = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if (!keepLastTable) {
    db.exec(`DROP TABLE repo_commits;
      ALTER TABLE rooms DROP COLUMN commit_message;
      ALTER TABLE rooms DROP COLUMN commit_by;
      ALTER TABLE rooms DROP COLUMN commit_version;`);
  }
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

test('si una migración falla, el error dice dónde está el respaldo y cómo volver', (t) => {
  const dir = tempDir(t);
  const { latest } = oldBase(dir, true);

  assert.throws(() => openDatabase(join(dir, 'salas.db')), (error: Error) => {
    const [file] = readdirSync(join(dir, 'respaldos'));
    assert.ok(file);
    assert.ok(error.message.includes(join(dir, 'respaldos', file)));
    assert.match(error.message, /No se pudo actualizar la base.+versión anterior del código.+-wal y -shm/);
    return true;
  });
  assert.equal(versionOf(join(dir, 'salas.db')), latest - 1);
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
  assert.throws(() => openDatabase(join(newer, 'salas.db'), INSTALLED_HELP), (error: Error) => {
    assert.match(error.message, /Instalá la versión nueva de Salas/);
    assert.doesNotMatch(error.message, /git pull/);
    return true;
  });

  const failing = tempDir(t);
  oldBase(failing, true);
  assert.throws(() => openDatabase(join(failing, 'salas.db'), INSTALLED_HELP), (error: Error) => {
    assert.match(error.message, /instalá la versión anterior de Salas/);
    assert.doesNotMatch(error.message, /versión anterior del código/);
    return true;
  });
});
