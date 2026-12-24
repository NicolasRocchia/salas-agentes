import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { WINDOW_HEADER } from '../src/shared/network.ts';
import type { CliOutput } from '../src/server/adapters/connection.ts';
import { Connections } from '../src/server/connections.ts';
import { startApp } from './helpers.ts';

const KEY = 'clave-de-la-ventana';
const wanted = { name: 'salas', url: 'http://127.0.0.1:4310/mcp' };
const done: CliOutput = { exitCode: 0, stdout: '', stderr: '' };

async function setUp(t: TestContext, withService = true) {
  const store = { codex: null as string | null, writes: 0, touched: 0 };
  const connections = new Connections(wanted, {
    findProgram: async (adapter) => {
      store.touched++;
      return adapter === 'codex' ? { command: 'codex', prefix: [] } : null;
    },
    claudeConfig: async () => {
      store.touched++;
      return null;
    },
    run: async (_program, args) => {
      store.touched++;
      if (args[1] === 'get') {
        if (store.codex === null) return { exitCode: 1, stdout: '', stderr: "Error: No MCP server named 'salas' found.\n" };
        return { ...done, stdout: JSON.stringify({ name: 'salas', enabled: true, transport: { type: 'streamable_http', url: store.codex } }) };
      }
      store.writes++;
      store.codex = args[1] === 'add' ? args[4]! : null;
      return done;
    },
  });
  const { origin } = await startApp(t, [], [], KEY, withService ? connections : undefined);
  const call = (path: string, { body, key = KEY, from = origin }: { body?: object; key?: string | null; from?: string | null } = {}) =>
    fetch(origin + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(from && { Origin: from }),
        ...(key && { [WINDOW_HEADER]: key }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
  const json = async (path: string, options?: Parameters<typeof call>[1]) => (await (await call(path, options)).json()) as Record<string, any>;
  return { call, json, store };
}

test('las conexiones solo se leen y se cambian desde la ventana', async (t) => {
  const { call, json, store } = await setUp(t);
  for (const key of [null, 'otra-clave']) {
    assert.equal((await call('/api/connections/codex', { key })).status, 403);
    assert.equal((await call('/api/connections/codex', { body: { action: 'connect' }, key })).status, 403);
    assert.match((await json('/api/connections/codex', { body: { action: 'connect' }, key })).message, /usá la app de Salas/);
    assert.equal((await json('/api/chats/options', { key })).canConnect, false);
  }
  assert.equal((await call('/api/connections/codex', { body: { action: 'connect' }, from: 'https://ejemplo.com' })).status, 403);
  assert.equal((await call('/api/connections/codex', { from: 'https://ejemplo.com' })).status, 403);
  assert.equal(store.touched, 0);
  assert.equal((await json('/api/chats/options')).canConnect, true);
});

test('desde la ventana se lee, se conecta y se quita', async (t) => {
  const { call, json, store } = await setUp(t);
  const read = await call('/api/connections/codex');
  assert.equal(read.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await read.json(), { state: 'absent' });
  assert.deepEqual(await json('/api/connections/claude-code'), { state: 'missing-program' });
  assert.equal((await call('/api/connections/otro')).status, 400);

  assert.deepEqual(await json('/api/connections/codex', { body: { action: 'connect' } }), { state: 'same' });
  assert.equal(store.codex, wanted.url);
  assert.deepEqual(await json('/api/connections/codex', { body: { action: 'remove' } }), { state: 'absent' });
  assert.equal(store.codex, null);

  const nothing = await call('/api/connections/codex', { body: { action: 'update' } });
  assert.deepEqual(
    [nothing.status, nothing.headers.get('cache-control'), await nothing.json()],
    [409, null, { message: 'La conexión de Codex cambió mientras mirabas esto. No se cambió nada.', code: 'connection_changed_untouched', values: { program: 'Codex' } }],
  );
  assert.equal(store.codex, null);

  const missing = await call('/api/connections/claude-code', { body: { action: 'connect' } });
  assert.deepEqual(
    [missing.status, await missing.json()],
    [409, { message: 'Falta instalar Claude Code en esta PC.', code: 'connection_program_missing', values: { program: 'Claude Code' } }],
  );
  assert.deepEqual(await json('/api/connections/claude-code', { body: { action: 'remove' } }), {
    message: 'La conexión de Claude Code no es la que escribe Salas. No se quitó nada.',
    code: 'connection_not_ours',
    values: { program: 'Claude Code' },
  });
});

test('la dirección y el nombre no salen del pedido', async (t) => {
  const { call, json, store } = await setUp(t);
  for (const body of [{ action: 'replace' }, { action: 'connect', seen: 'no-es-una-huella' }, {}]) {
    assert.equal((await call('/api/connections/codex', { body })).status, 400, JSON.stringify(body));
  }
  assert.equal((await call('/api/connections/otro', { body: { action: 'connect' } })).status, 400);
  assert.equal(store.writes, 0);

  await json('/api/connections/codex', { body: { action: 'connect', url: 'https://ejemplo.com/mcp', name: 'otra' } });
  assert.equal(store.codex, wanted.url);

  store.codex = 'http://127.0.0.1:9/mcp';
  const codex = await json('/api/connections/codex');
  assert.equal(codex.state, 'different');
  const changed = await call('/api/connections/codex', { body: { action: 'connect', seen: 'a'.repeat(64) } });
  assert.deepEqual([changed.status, await changed.json()], [409, { message: 'La conexión cambió mientras mirabas esto. Revisala de nuevo.', code: 'connection_changed' }]);
  assert.equal(store.codex, 'http://127.0.0.1:9/mcp');
  assert.deepEqual(await json('/api/connections/codex', { body: { action: 'connect', seen: codex.seen } }), { state: 'same' });
  assert.equal(store.codex, wanted.url);
});

test('sin el servicio, las rutas responden que hay que usar la app', async (t) => {
  const { call, json } = await setUp(t, false);
  assert.equal((await call('/api/connections/codex')).status, 403);
  assert.equal((await json('/api/chats/options')).canConnect, false);
});
