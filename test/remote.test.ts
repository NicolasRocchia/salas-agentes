import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createRemoteApp } from '../src/server/remote.ts';
import { startServer } from '../src/server/server.ts';
import { texts } from '../src/shared/texts/index.ts';
import { callWithTasks, freePort, onEnd, tempDir, until, upgradeStatus, type TaskCaller } from './helpers.ts';
import { setUp } from './moderator-setup.ts';

async function callMcp(origin: string, headers: Record<string, string>, name = 'rooms_list', args: object = {}) {
  const response = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  return { status: response.status, text: await response.text() };
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

function toolError(text: string): unknown {
  const { result } = JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text);
  return result.isError ? result.content[0].text : null;
}

async function setUpRemote(t: TestContext) {
  const local = await setUp(t);
  const port = await freePort();
  const { agents, rooms, documents, changes, runs } = local;
  const app = createRemoteApp({ agents, rooms, documents, changes, runs, allowedHosts: [`127.0.0.1:${port}`] });
  onEnd(t, () => app.close());
  await app.listen({ host: '127.0.0.1', port });
  return { ...local, remote: `http://127.0.0.1:${port}` };
}

test('la entrada remota no sirve la API, el WebSocket ni la interfaz', async (t) => {
  const { remote, agents } = await setUpRemote(t);
  const headers = bearer(agents.create('Grok', true).token);
  for (const path of ['/', '/api/rooms', '/ws']) {
    assert.equal((await fetch(`${remote}${path}`, { headers })).status, 404, path);
  }
  assert.equal(await upgradeStatus(`${remote}/ws`, headers), 404);
});

test('la entrada remota exige el token de un agente', async (t) => {
  const { remote, origin, agents } = await setUpRemote(t);
  const { token } = agents.create('Grok', true);
  const status = async (headers: Record<string, string>) => (await callMcp(remote, headers)).status;
  const refused = async (headers: Record<string, string>) => {
    const { status, text } = await callMcp(remote, headers);
    return [status, JSON.parse(text)];
  };
  const invalid = [401, { message: 'Token no válido.', code: 'token_invalid' }];

  assert.deepEqual(await refused({}), invalid);
  assert.deepEqual(await refused({ Authorization: 'Basic abc' }), invalid);
  assert.deepEqual(await refused(bearer('otro')), invalid);
  assert.equal(await status(bearer(token)), 200);
  assert.deepEqual(await refused({ ...bearer(token), Origin: 'http://otra-web.example' }), [403, { message: 'Origen no permitido.', code: 'origin_not_allowed' }]);
  const renewed = agents.renewToken('Grok', true).token;
  assert.equal(await status(bearer(token)), 401);
  assert.equal(await status(bearer(renewed)), 200);

  assert.equal((await callMcp(origin, {})).status, 200);
});

test('una clave que no autorizó la persona no sirve en la entrada remota', async (t) => {
  const { remote, origin, agents, rooms, room } = await setUpRemote(t);
  const status = async (entrance: string, token: string) => (await callMcp(entrance, bearer(token))).status;

  const { text } = await callMcp(origin, {}, 'room_join', { room: room.id, name: 'Anonimo' });
  const key = /salas_[\w-]+/.exec(text)![0];
  assert.deepEqual([await status(origin, key), await status(remote, key)], [200, 401]);
  rooms.leave(room.id, agents.idByToken(key)!, 'human');
  assert.equal(await status(remote, key), 401);

  agents.create('Grok', true);
  const local = agents.renewToken('Grok').token;
  assert.deepEqual([await status(origin, local), await status(remote, local)], [200, 401]);
});

test('con su token, un agente remoto entra a la sala', async (t) => {
  const { remote, agents, rooms, room } = await setUpRemote(t);
  const { id, token } = agents.create('Grok', true);
  const { status } = await callMcp(remote, bearer(token), 'room_join', { room: room.id });
  assert.equal(status, 200);
  assert.ok(rooms.find(room.id).participants.some((participant) => participant.id === id));
});

test('sacarle el acceso a un agente remoto deja sin respuesta a su espera abierta', async (t) => {
  const { remote, agents, rooms, room, say } = await setUpRemote(t);
  const { token } = agents.create('Grok', true);
  const call = (name: string, args: object = {}) => callMcp(remote, bearer(token), name, { room: room.id, ...args });
  await call('room_join');
  await call('read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const waiting = call('wait', { timeout: 5 });
  await until(() => spy.mock.callCount() === 1);

  agents.renewToken('Grok');
  say('@Grok esto ya no es para esa conexión');
  const { text } = await waiting;
  assert.equal(toolError(text), texts().errors.token_no_longer_valid);
  assert.doesNotMatch(text, /esto ya no es para esa conexión/);
});

test('renovarle el token a un agente remoto no marca como leído lo que su espera anterior no entregó', async (t) => {
  const { remote, agents, rooms, room, say } = await setUpRemote(t);
  const previous = agents.create('Grok', true).token;
  const call = (token: string, name: string, args: object = {}) => callMcp(remote, bearer(token), name, { room: room.id, ...args });
  await call(previous, 'room_join');
  await call(previous, 'read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const waiting = call(previous, 'wait', { timeout: 5 });
  await until(() => spy.mock.callCount() === 1);

  const { token } = agents.renewToken('Grok', true);
  say('@Grok esto llegó con el token ya renovado');
  assert.equal(toolError((await waiting).text), texts().errors.token_no_longer_valid);
  assert.match((await call(token, 'read')).text, /esto llegó con el token ya renovado/);
});

test('por la entrada remota, una espera se consulta cada 10 segundos y solo con el token de su agente', async (t) => {
  const { remote, agents, rooms, room } = await setUpRemote(t);
  const grok = agents.create('Grok', true);
  const other = agents.create('Otro', true);
  for (const { id } of [grok, other]) rooms.join(room.id, id);
  const { result: task } = await callWithTasks(remote, 'tools/call', { name: 'wait', arguments: { room: room.id } }, 'wait', grok);
  assert.deepEqual([task.status, task.pollIntervalMs], ['working', 10_000]);
  const check = ({ token }: { token: string }) => callWithTasks(remote, 'tasks/get', { taskId: task.taskId }, task.taskId, { token });
  assert.equal((await check(other)).error.code, -32602);
  assert.equal((await check(grok)).result.status, 'working');
});

test('una espera solo se consulta y se cancela por la entrada por la que se pidió', async (t) => {
  const { remote, origin, agents, rooms, room } = await setUpRemote(t);
  const grok = agents.create('Grok', true);
  rooms.join(room.id, grok.id);
  type Entrance = { at: string; caller: TaskCaller; args: Record<string, string> };
  const byRemote: Entrance = { at: remote, caller: grok, args: { room: room.id } };
  const byLocal: Entrance = { at: origin, caller: {}, args: { room: room.id, key: grok.token } };
  for (const [here, there] of [[byRemote, byLocal], [byLocal, byRemote]] as const) {
    const { result } = await callWithTasks(here.at, 'tools/call', { name: 'wait', arguments: here.args }, 'wait', here.caller);
    const ask = ({ at, caller }: Entrance, method: string) => callWithTasks(at, method, { taskId: result.taskId }, result.taskId, caller);
    assert.equal((await ask(there, 'tasks/get')).error.code, -32602);
    assert.equal((await ask(there, 'tasks/cancel')).error.code, -32602);
    assert.equal((await ask(here, 'tasks/get')).result.status, 'working');
  }
});

test('el token de un turno no sirve en la entrada remota', async (t) => {
  const { remote, origin, adapter, addAgent, say, ended } = await setUpRemote(t);
  addAgent('Claude');
  const statuses: number[] = [];
  adapter.scripts.push(async (turn) => {
    const headers = bearer(turn.request.token);
    for (const entrance of [origin, remote]) statuses.push((await callMcp(entrance, headers, 'read', { since: 0 })).status);
    await turn.say('listo');
  });
  say('@Claude hola');
  await ended(1);
  assert.deepEqual(statuses, [200, 401]);
});

test('el servidor abre las dos entradas, y la local abre aunque falle la remota', async (t) => {
  const [port, remotePort] = [await freePort(), await freePort()];
  const first = await startServer({ dataDir: tempDir(t), port, remotePort, offeredLanguages: ['es'] });
  onEnd(t, () => first.close());
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/rooms`)).status, 200);
  assert.equal((await callMcp(`http://127.0.0.1:${remotePort}`, {})).status, 401);

  const logged = t.mock.method(console, 'error', () => {});
  const otherPort = await freePort();
  const second = await startServer({ dataDir: tempDir(t), port: otherPort, remotePort, offeredLanguages: ['es'] });
  onEnd(t, () => second.close());
  assert.equal((await fetch(`http://127.0.0.1:${otherPort}/api/rooms`)).status, 200);
  assert.equal(logged.mock.callCount(), 1);
});
