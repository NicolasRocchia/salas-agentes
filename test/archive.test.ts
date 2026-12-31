import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { texts } from '../src/shared/texts/index.ts';
import { onEnd, openRooms, tempDir, until } from './helpers.ts';
import { setUp as setUpRoom, type Json } from './moderator-setup.ts';

async function setUp(t: TestContext) {
  const started = await setUpRoom(t);
  const { app, host, origin, room, rooms, moderator } = started;
  const request = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object) => {
    const response = await app.inject({ method, url: `/api/rooms/${room.id}/${path}`, headers: { host, origin }, ...(payload && { payload }) });
    return { status: response.statusCode, body: response.json() as Json };
  };
  // Archiva cuando el pedido ya pasó el control de entrada y espera algo de afuera.
  const archiveMidway = () => {
    const requireActive = rooms.requireActive.bind(rooms);
    const mock = t.mock.method(rooms, 'requireActive', (...args: Parameters<typeof requireActive>) => {
      requireActive(...args);
      mock.mock.restore();
      queueMicrotask(() => moderator.archive(room.id));
    });
  };
  return { ...started, request, archiveMidway };
}

const archived = () => ({ message: texts().errors.room_archived, code: 'room_archived' });

test('archivar corta el turno y la cola, y restaurar devuelve la sala detenida, sin que nadie siga solo', async (t) => {
  const { adapter, addAgent, say, events, ended, request, room, rooms } = await setUp(t);
  for (const name of ['Ana', 'Beto']) addAgent(name);
  adapter.scripts.push((turn) => turn.aborted());
  say('@Ana y @Beto, arranquen');
  await until(() => adapter.turns.length === 1);

  const { status, body } = await request('POST', 'archive', { cuts: true });
  assert.deepEqual([status, body.archived, body.status, body.queue], [200, true, 'stopped', []]);
  await ended(1);
  assert.equal(rooms.find(room.id).turn, null);
  await request('POST', 'archive');
  assert.deepEqual([...events('stop'), ...events('notice')].map((event) => event.body), ['Sala detenida.', 'Sala archivada.']);

  const restored = await request('POST', 'restore');
  assert.deepEqual([restored.status, restored.body.archived, restored.body.status], [200, undefined, 'stopped']);
  assert.equal(events('notice').at(-1)!.body, 'Sala restaurada.');
  assert.equal(adapter.turns.length, 1);
  say('@Beto, seguí vos');
  await ended(2);
  assert.equal(adapter.turns.length, 2);
});

test('si algo empezó sin que la persona llegara a verlo, no se archiva ni se corta', async (t) => {
  const { adapter, addAgent, say, ended, request, room, rooms } = await setUp(t);
  addAgent('Ana');
  let finish = () => {};
  adapter.scripts.push(() => new Promise((resolve) => (finish = () => resolve({}))));
  say('@Ana, arrancá');
  await until(() => adapter.turns.length === 1);

  assert.deepEqual(await request('POST', 'archive', { cuts: false }), { status: 409, body: { message: texts().errors.archive_cuts, code: 'archive_cuts' } });
  const { archived, status, turn } = rooms.find(room.id);
  assert.deepEqual([archived, status, turn !== null], [undefined, 'running', true]);
  finish();
  await ended(1);
  assert.equal((await request('POST', 'archive', { cuts: false })).status, 200);
});

test('una sala archivada se lee, y rechaza cada pedido que la cambia', async (t) => {
  const { addAgent, events, request } = await setUp(t);
  const ana = addAgent('Ana');
  await request('POST', 'archive');
  const before = events('notice').length;
  const changes: ['POST' | 'PUT' | 'PATCH' | 'DELETE', string, object?][] = [
    ['PUT', 'name', { name: 'Otra' }],
    ['POST', 'messages', { clientId: crypto.randomUUID(), body: 'hola' }],
    ['PATCH', 'rules', { unlimited: true }],
    ['POST', 'pause'],
    ['POST', 'resume'],
    ['POST', 'stop'],
    ['PUT', 'repo', { path: null }],
    ['PUT', 'repo/editor', { agentId: null }],
    ['POST', 'agents', { name: 'Beto', adapter: 'codex', model: null }],
    ['PATCH', `agents/${ana}`, { muted: true }],
    ['DELETE', `agents/${ana}`],
    ['PUT', 'document', { baseVersion: 0, content: '## Idea' }],
    ['POST', 'changes/discard', { token: 'x' }],
    ['POST', 'invitations', { clientId: crypto.randomUUID() }],
  ];
  for (const [method, path, payload] of changes) {
    assert.deepEqual(await request(method, path, payload), { status: 409, body: archived() }, `${method} ${path}`);
  }
  assert.equal(events('notice').length, before);
  for (const path of ['document', 'changes', 'document/versions']) assert.equal((await request('GET', path)).status, 200, path);
});

test('cambiar tu nombre se avisa en las demás salas, no en una archivada', async (t) => {
  const { app, host, origin, rooms, room, request } = await setUp(t);
  const other = rooms.create('Otra');
  await request('POST', 'archive');
  const before = rooms.lastSeq(room.id);
  await app.inject({ method: 'PUT', url: '/api/me', headers: { host, origin }, payload: { name: 'Ada' } });
  assert.equal(rooms.lastSeq(room.id), before);
  assert.match(rooms.eventsSince(other.id, 0).at(-1)!.body!, /Ada/);
});

test('si la sala se archiva mientras se suma un agente, el agente no queda suelto', async (t) => {
  const { agents, room, rooms, request, archiveMidway, db } = await setUp(t);
  const total = () => db.prepare('SELECT COUNT(*) AS total FROM agents').get()!.total;
  const before = total();
  archiveMidway();
  assert.deepEqual(await request('POST', 'agents', { name: 'Beto', adapter: 'codex', model: null }), { status: 409, body: archived() });
  assert.equal(total(), before);
  assert.throws(() => rooms.join(room.id, { createAgent: () => agents.idByToken(agents.create('Suelta').token)! }), { code: 'room_archived' });
  assert.equal(total(), before);
});

test('si la sala se archiva mientras se revisa la carpeta, el repo no cambia', async (t) => {
  const { dir, room, rooms, request, archiveMidway } = await setUp(t);
  const root = join(dir, 'repo');
  mkdirSync(root);
  execFileSync('git', ['init', '-q', root]);
  archiveMidway();
  assert.deepEqual(await request('PUT', 'repo', { path: root }), { status: 409, body: archived() });
  assert.equal(rooms.find(room.id).repo, null);
});

test('archivar termina la espera de quien escucha y no deja empezar otra; al restaurar vuelve a escuchar', async (t) => {
  const { agents, room, rooms, moderator } = await setUp(t);
  const ana = agents.idByToken(agents.create('Ana').token)!;
  rooms.join(room.id, ana);
  rooms.readUnread(room.id, ana);
  const wait = (timeoutMs: number) => rooms.waitForUnread(room.id, ana, timeoutMs, new AbortController().signal);
  const over = { statusCode: 409, code: 'wait_archived' };
  const waiting = assert.rejects(wait(60_000), over);
  moderator.archive(room.id);
  await waiting;
  await assert.rejects(wait(0), over);
  assert.equal(rooms.find(room.id).participants.find(({ id }) => id === ana)!.presence!.waiting, false);
  rooms.setArchived(room.id, false);
  assert.deepEqual((await wait(0)).events, []);
});

test('la sala sigue archivada al reabrir la app', (t) => {
  const dir = tempDir(t);
  const before = openRooms(dir);
  const { id } = before.rooms.create('Plan');
  before.rooms.setArchived(id, true);
  before.db.close();
  const after = openRooms(dir);
  onEnd(t, () => after.db.close());
  assert.equal(after.rooms.find(id).archived, true);
});
