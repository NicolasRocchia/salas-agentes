import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../src/server/db.ts';
import { ClientIdConflictError, RoomNotFoundError } from '../src/server/rooms.ts';
import { onEnd, openRooms, tempDir } from './helpers.ts';

test('el historial sobrevive a un reinicio', (t) => {
  const dir = tempDir(t);
  const first = openRooms(dir);
  const room = first.rooms.create('Pruebas');
  first.rooms.postMessage({ roomId: room.id, author: 'human', body: 'hola', clientId: 'a' });
  const before = first.rooms.eventsSince(room.id, 0);
  first.db.close();

  const second = openRooms(dir);
  onEnd(t, () => second.db.close());
  assert.deepEqual(second.rooms.list(), [room]);
  assert.deepEqual(second.rooms.eventsSince(room.id, 0), before);
  assert.deepEqual(before.map((event) => event.type), ['join', 'message']);
});

test('crear una sala crea su carpeta de trabajo', (t) => {
  const dir = tempDir(t);
  const { db, rooms } = openRooms(dir);
  onEnd(t, () => db.close());
  assert.ok(existsSync(join(dir, 'salas', rooms.create('Pruebas').id)));
});

test('si no se puede guardar la sala, no queda la carpeta ni se avisa', (t) => {
  const dir = tempDir(t);
  const { db, rooms } = openRooms(dir);
  onEnd(t, () => db.close());
  let notices = 0;
  rooms.subscribe(() => notices++);
  db.exec(`CREATE TRIGGER falla BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'falla'); END`);

  assert.throws(() => rooms.create('Pruebas'), /falla/);
  assert.deepEqual(rooms.list(), []);
  assert.deepEqual(readdirSync(join(dir, 'salas')), []);
  assert.equal(notices, 0);
});

test('reintentar un envío devuelve el evento original', (t) => {
  const { db, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const room = rooms.create('Pruebas');
  const message = { roomId: room.id, author: 'human', body: 'hola', clientId: 'a' };
  let notices = 0;
  rooms.subscribe(() => notices++);

  const first = rooms.postMessage(message);
  const retry = rooms.postMessage(message);

  assert.deepEqual(retry, { event: first.event, created: false });
  assert.equal(notices, 1);
  assert.throws(() => rooms.postMessage({ ...message, body: 'otro' }), ClientIdConflictError);
  assert.equal(rooms.eventsSince(room.id, 0).length, 2);
});

test('el registro rechaza UPDATE, DELETE y REPLACE', (t) => {
  const { db, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const room = rooms.create('Pruebas');
  rooms.postMessage({ roomId: room.id, author: 'human', body: 'hola', clientId: 'a' });
  const before = rooms.eventsSince(room.id, 0);

  for (const sql of [
    `UPDATE events SET body = 'x'`,
    `DELETE FROM events`,
    `INSERT OR REPLACE INTO events (room_id, type, author, body, client_id, created_at)
     VALUES ('${room.id}', 'message', 'human', 'x', 'a', '')`,
  ]) {
    assert.throws(() => db.exec(sql), /solo crece/);
  }
  assert.deepEqual(rooms.eventsSince(room.id, 0), before);
});

test('una conexión que falla no impide avisar a las demás', (t) => {
  const { db, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  t.mock.method(console, 'error', () => {});
  let notices = 0;
  rooms.subscribe(() => {
    throw new Error('conexión rota');
  });
  rooms.subscribe(() => notices++);
  rooms.create('Pruebas');
  assert.equal(notices, 2);
});

test('una sala inexistente da error', (t) => {
  const { db, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  assert.throws(() => rooms.eventsSince('nada', 0), RoomNotFoundError);
});

test('no abre una base de una versión más nueva', (t) => {
  const dir = tempDir(t);
  const { db } = openRooms(dir);
  db.exec('PRAGMA user_version = 99');
  db.close();
  assert.throws(() => openDatabase(join(dir, 'salas.db')), /más nueva/);
});
