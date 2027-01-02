import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage } from '../src/shared/texts/index.ts';
import type { Room } from '../src/shared/types.ts';
import { arrange, describeInbox, glyphOf, inboxItems, nextPicked, waitingRooms } from '../src/web/inbox.ts';

const room = (id: string, over: Partial<Room> = {}) => ({
  id, status: 'idle', paused: false, turn: null, run: null, asks: [], raises: [], participants: [], pendingChanges: 0, editor: null, ...over,
}) as Room;
const ask = { seq: 1, agentId: 'Ana', text: '¿Sigo?', at: '2026-12-19T12:00:00.000Z' };
const turn = { id: 't', agentId: 'Ana', startedAt: '2026-12-19T12:00:00.000Z' };

test('cada sala lleva una sola marca, por lo que más importa', () => {
  assert.equal(glyphOf(room('a'), null), null);
  assert.equal(glyphOf(room('a'), 'new'), 'unread');
  assert.equal(glyphOf(room('a', { status: 'stopped' }), 'mention'), 'stopped');
  assert.equal(glyphOf(room('a', { status: 'limit' }), 'new'), 'limit');
  assert.equal(glyphOf(room('a', { status: 'limit', paused: true }), null), 'paused');
  assert.equal(glyphOf(room('a', { status: 'running', paused: true, turn }), null), 'running');
  assert.equal(glyphOf(room('a', { status: 'running', turn, asks: [ask] }), 'new'), 'turn');
  // Los archivos del editor no esperan mientras sigue en su turno: todavía puede cambiarlos.
  assert.equal(glyphOf(room('a', { turn, editor: 'Ana', pendingChanges: 2 }), null), 'running');
  assert.equal(glyphOf(room('a', { editor: 'Ana', pendingChanges: 2 }), null), 'turn');
});

test('un comando corriendo marca la sala como en curso, y uno que espera permiso, como que te toca', () => {
  const run = (state: 'pending' | 'running') => ({ id: 'r', state, command: 'npm test', requestedBy: 'Ana', requesterName: 'Ana' }) as NonNullable<Room['run']>;
  assert.equal(glyphOf(room('a', { run: run('running') }), 'new'), 'running');
  assert.equal(glyphOf(room('a', { run: run('running'), paused: true }), null), 'running');
  assert.equal(glyphOf(room('a', { run: run('pending') }), null), 'turn');
});

test('la cola junta lo pendiente de todas las salas, y lo nuevo va al final aunque su sala esté antes', () => {
  const second = { ...ask, seq: 2, text: '¿Y el puerto?' };
  const rooms = [room('a'), room('b', { asks: [ask] }), room('c', { editor: 'Ana', pendingChanges: 1 })];
  const keys = (given: Room[], before: string[] = []) => arrange(before, inboxItems(given, Date.now())).map(({ key }) => key);
  assert.deepEqual(waitingRooms(rooms).map(({ id }) => id), ['b', 'c']);
  const before = keys(rooms);
  assert.deepEqual(before.map((key) => key.split('/')[0]), ['b', 'c']);
  const now = keys([room('a', { asks: [second] }), ...rooms.slice(1)], before);
  assert.deepEqual(now.slice(0, 2), before);
  assert.equal(now[2]!.split('/')[0], 'a');
});

test('al resolver lo que estaba abierto se abre lo que sigue, y si era lo último, lo que queda', () => {
  assert.equal(nextPicked(['a', 'b', 'c'], ['a', 'b', 'c'], 'b'), 'b');
  assert.equal(nextPicked(['a', 'b', 'c'], ['a', 'c'], 'b'), 'c');
  assert.equal(nextPicked(['a', 'b'], ['a'], 'b'), 'a');
  assert.equal(nextPicked(['a'], [], 'a'), null);
});

test('el renglón de la lista dice en cuántas salas te toca', () => {
  assert.equal(describeInbox(0), 'Nada te espera');
  assert.equal(describeInbox(1), 'Te toca en 1 sala');
  assert.equal(describeInbox(3), 'Te toca en 3 salas');
});

test('en inglés, el renglón de la lista dice lo mismo', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.equal(describeInbox(0), 'Nothing is waiting for you');
  assert.equal(describeInbox(1), 'Your turn in 1 room');
  assert.equal(describeInbox(3), 'Your turn in 3 rooms');
});
