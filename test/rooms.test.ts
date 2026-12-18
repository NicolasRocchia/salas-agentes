import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../src/server/db.ts';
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
  rooms.subscribe(({ type }) => type === 'event' && notices++);

  const first = rooms.postMessage(message);
  const retry = rooms.postMessage(message);

  assert.deepEqual(retry, { event: first.event, created: false });
  assert.equal(notices, 1);
  assert.throws(() => rooms.postMessage({ ...message, body: 'otro' }), /ya se usó/);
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
  assert.throws(() => rooms.eventsSince('nada', 0), /no existe/);
});

test('no abre una base de una versión más nueva', (t) => {
  const dir = tempDir(t);
  const { db } = openRooms(dir);
  db.exec('PRAGMA user_version = 99');
  db.close();
  assert.throws(() => openDatabase(join(dir, 'salas.db')), /más nueva/);
});

test('la sala dice cuál fue el último mensaje de un agente y el último que nombra a la persona', (t) => {
  const { db, agents, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const room = rooms.create('Novedades');
  const ana = agents.idByToken(agents.create('Ana').token)!;
  rooms.join(room.id, ana);
  const seen = () => {
    const { lastMessageSeq, lastMentionSeq } = rooms.find(room.id);
    return [lastMessageSeq, lastMentionSeq];
  };
  assert.deepEqual(seen(), [0, 0]);
  rooms.postMessage({ roomId: room.id, author: 'human', body: 'hola @Ana, soy @Nico' });
  rooms.addNotice(room.id, 'Un aviso que nombra a @Nico.');
  assert.deepEqual(seen(), [0, 0]);
  const reply = rooms.postMessage({ roomId: room.id, author: ana, body: 'acá estoy' }).event.seq;
  assert.deepEqual(seen(), [reply, 0]);
  const asks = rooms.postMessage({ roomId: room.id, author: ana, body: '@nico, ¿sigo?' }).event.seq;
  const plain = rooms.postMessage({ roomId: room.id, author: ana, body: 'mientras tanto leo el repo' }).event.seq;
  assert.deepEqual(seen(), [plain, asks]);
  rooms.postMessage({ roomId: room.id, author: 'human', body: 'seguí' });
  assert.deepEqual(seen(), [plain, asks]);
  assert.deepEqual(rooms.list().map(({ lastMessageSeq, lastMentionSeq }) => [lastMessageSeq, lastMentionSeq]), [[plain, asks]]);
});

test('una mención escrita dentro de código no cuenta como mención', (t) => {
  const { db, agents, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const room = rooms.create('Código');
  const ana = agents.idByToken(agents.create('Ana').token)!;
  const beto = agents.idByToken(agents.create('Beto').token)!;
  for (const id of [ana, beto]) rooms.join(room.id, id);
  rooms.setRules(room.id, { responders: 'mentioned' });
  const post = (author: string, body: string, mentions?: string[]) => rooms.postMessage({ roomId: room.id, author, body, mentions }).event;

  const inCode = post('human', 'Mirá esto:\n```\n@Ana\n```\ny también `@Beto`');
  assert.deepEqual([inCode.mentions, inCode.called], [[], []]);
  const mixed = post('human', '`@Ana` no, @Beto sí');
  assert.deepEqual([mixed.mentions, mixed.called], [[beto], [beto]]);
  const explicit = post('human', 'sin nombres en el texto, `@Beto`', ['Ana']);
  assert.deepEqual(explicit.mentions, [ana]);
  const quoted = post(ana, 'el comando es `echo @Nico`');
  assert.deepEqual(quoted.mentions, []);
  assert.equal(rooms.find(room.id).lastMentionSeq, 0);
});
