import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import type { AdapterId } from '../src/shared/adapters.ts';
import type { CliOutput } from '../src/server/adapters/connection.ts';
import { Connections, nativeConnectionsIO, type ConnectionsIO } from '../src/server/connections.ts';
import { tempDir, until } from './helpers.ts';

const wanted = { name: 'salas', url: 'http://127.0.0.1:4310/mcp' };
const PREVIOUS = { type: 'http', url: wanted.url };
const OURS = { ...PREVIOUS, timeout: 300_000 };
const ADD = `claude-code mcp add-json --scope user salas ${JSON.stringify(OURS)}`;
const ADD_PREVIOUS = `claude-code mcp add --scope user --transport http salas ${wanted.url}`;
const REMOVE = 'claude-code mcp remove --scope user salas';
const done: CliOutput = { exitCode: 0, stdout: '', stderr: '' };

interface Fake {
  io: ConnectionsIO;
  calls: string[];
  claude: Record<string, unknown> | 'broken' | null;
  codex: Record<string, unknown> | 'broken' | null;
  installed: Set<AdapterId>;
  failWrites: boolean;
  gate: Promise<void> | null;
  intercept: ((call: string) => CliOutput | undefined) | null;
}

function fake(): Fake {
  const state: Fake = { calls: [], claude: null, codex: null, installed: new Set(['claude-code', 'codex']), failWrites: false, gate: null, intercept: null, io: null! };
  const codexEntry = (url: unknown, extra: object = {}) => ({
    name: 'salas',
    enabled: true,
    disabled_reason: null,
    transport: { type: 'streamable_http', url, bearer_token_env_var: null, http_headers: null, ...extra },
    tool_timeout_sec: null,
  });
  state.io = {
    findProgram: async (adapter) => (state.installed.has(adapter) ? { command: adapter, prefix: [] } : null),
    claudeConfig: async () => {
      if (state.claude === 'broken') return '{ roto';
      return state.claude === null ? null : JSON.stringify({ mcpServers: { salas: state.claude } });
    },
    run: async ({ command }, args) => {
      state.calls.push([command, ...args].join(' '));
      await state.gate;
      const action = args[1];
      const intercepted = state.intercept?.([command, ...args].join(' '));
      if (intercepted) return intercepted;
      if (command === 'codex' && action === 'get') {
        if (state.codex === 'broken') return { exitCode: 1, stdout: '', stderr: 'Error: failed to load bootstrap configuration' };
        if (state.codex === null) return { exitCode: 1, stdout: '', stderr: "Error: No MCP server named 'salas' found.\n" };
        return { ...done, stdout: JSON.stringify(codexEntry(state.codex.url, state.codex.extra as object)) };
      }
      if (state.failWrites) return { exitCode: 1, stdout: '', stderr: 'clave-secreta en el error' };
      const target = command === 'codex' ? 'codex' : 'claude';
      if (action === 'remove') state[target] = null;
      else if (target === 'codex') state.codex = { url: args[4] };
      else if (state.claude !== null) return { exitCode: 1, stdout: '', stderr: 'MCP server salas already exists in user config' };
      else state.claude = action === 'add-json' ? JSON.parse(args[5]!) : { type: 'http', url: args[7] };
      return done;
    },
  };
  return state;
}

const writes = (state: Fake) => state.calls.filter((call) => !call.includes(' get '));

test('conectar agrega la conexión cuando no existe y no escribe si ya es la misma', async () => {
  for (const adapter of ['claude-code', 'codex'] as const) {
    const state = fake();
    const connections = new Connections(wanted, state.io);
    assert.deepEqual(await connections.read(adapter), { state: 'absent' });
    assert.deepEqual(await connections.connect(adapter), { state: 'same' });
    assert.equal(writes(state).length, 1, adapter);
    assert.deepEqual(await connections.connect(adapter), { state: 'same' });
    assert.equal(writes(state).length, 1, adapter);
  }
  const state = fake();
  await new Connections(wanted, state.io).connect('claude-code');
  await new Connections(wanted, state.io).connect('codex');
  assert.deepEqual(writes(state), [
    ADD,
    'codex mcp add salas --url http://127.0.0.1:4310/mcp',
  ]);
});

test('no escribe sin programa ni con una configuración que no pudo leer', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  state.claude = 'broken';
  state.codex = 'broken';
  for (const adapter of ['claude-code', 'codex'] as const) {
    assert.deepEqual(await connections.read(adapter), { state: 'unreadable' });
    await assert.rejects(connections.connect(adapter), /No pude revisar/);
    await assert.rejects(connections.remove(adapter), /No se quitó nada/);
  }
  state.io.claudeConfig = async () => {
    throw new Error('EACCES');
  };
  assert.deepEqual(await connections.read('claude-code'), { state: 'unreadable' });

  state.installed.clear();
  assert.deepEqual(await connections.read('codex'), { state: 'missing-program' });
  await assert.rejects(connections.connect('codex'), /Falta instalar Codex/);
  assert.deepEqual(writes(state), []);
});

test('una conexión distinta no se reemplaza en Claude Code, y en Codex solo con la huella que se vio', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  state.claude = { type: 'http', url: 'http://127.0.0.1:9/mcp' };
  const claude = await connections.read('claude-code');
  assert.equal(claude.state, 'different');
  await assert.rejects(connections.connect('claude-code', claude.state === 'different' ? claude.seen : ''), /no la reemplaza/);
  await assert.rejects(connections.remove('claude-code'), /No se quitó nada/);

  state.codex = { url: 'http://127.0.0.1:9/mcp', extra: { http_headers: { Authorization: 'uno' } } };
  const seen = await connections.read('codex');
  assert.ok(seen.state === 'different');
  await assert.rejects(connections.connect('codex'), /cambió mientras mirabas esto/);
  state.codex = { url: 'http://127.0.0.1:9/mcp', extra: { http_headers: { Authorization: 'dos' } } };
  await assert.rejects(connections.connect('codex', seen.seen), /cambió mientras mirabas esto/);
  assert.deepEqual(writes(state), []);

  const current = await connections.read('codex');
  assert.ok(current.state === 'different');
  assert.deepEqual(await connections.connect('codex', current.seen), { state: 'same' });
  assert.equal(writes(state).length, 1);
});

const failed: CliOutput = { exitCode: 1, stdout: '', stderr: '' };

test('conectar no actualiza una conexión anterior; actualizar le agrega el plazo', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  state.claude = { ...PREVIOUS };
  assert.deepEqual(await connections.connect('claude-code'), { state: 'outdated' });
  assert.deepEqual(writes(state), []);
  assert.deepEqual(await connections.update('claude-code'), { state: 'same' });
  assert.deepEqual(state.claude, OURS);
  assert.deepEqual(writes(state), [REMOVE, ADD]);
  assert.deepEqual(await connections.update('claude-code'), { state: 'same' });
  assert.equal(writes(state).length, 2);
});

test('actualizar no toca una conexión ajena, ausente o ilegible', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  for (const entry of [{ ...PREVIOUS, timeout: 600_000 }, { ...PREVIOUS, headers: { Authorization: 'x' } }, null, 'broken'] as const) {
    state.claude = entry;
    await assert.rejects(connections.update('claude-code'), /No se cambió nada/);
    assert.equal(state.claude, entry);
  }
  state.codex = { url: wanted.url };
  assert.deepEqual(await connections.update('codex'), { state: 'same' });
  assert.deepEqual(writes(state), []);
});

test('si actualizar falla en el medio, repone la anterior solo si no quedó ninguna, y dice cómo quedó', async () => {
  const foreign = { type: 'http', url: 'http://127.0.0.1:9/mcp' };
  const run = async (intercept: (call: string, state: Fake) => CliOutput | undefined) => {
    const state = fake();
    state.claude = { ...PREVIOUS };
    state.intercept = (call) => intercept(call, state);
    const result = await new Connections(wanted, state.io).update('claude-code').catch((error: Error) => error.message);
    return { state, result };
  };

  const notRemoved = await run((call) => (call === REMOVE ? failed : undefined));
  assert.match(String(notRemoved.result), /quedó como estaba/);
  assert.deepEqual(writes(notRemoved.state), [REMOVE]);

  const restored = await run((call) => (call === ADD ? failed : undefined));
  assert.match(String(restored.result), /quedó como estaba/);
  assert.deepEqual(restored.state.claude, PREVIOUS);

  const lost = await run((call) => (call === REMOVE ? undefined : failed));
  assert.match(String(lost.result), /quedó sin la conexión a Salas\. Tocá Conectar/);
  assert.deepEqual(writes(lost.state), [REMOVE, ADD, ADD_PREVIOUS]);

  for (const trigger of [REMOVE, ADD]) {
    const replaced = await run((call, state) => {
      if (call !== trigger) return undefined;
      state.claude = foreign;
      return failed;
    });
    assert.match(String(replaced.result), /cambió en el medio/);
    assert.deepEqual(replaced.state.claude, foreign);
    assert.equal(writes(replaced.state).at(-1), trigger);

    const unreadable = await run((call, state) => {
      if (call !== trigger) return undefined;
      state.claude = 'broken';
      return failed;
    });
    assert.match(String(unreadable.result), /Puede haber quedado sin la conexión/);
    assert.equal(writes(unreadable.state).at(-1), trigger);
  }

  const addedWithError = await run((call, state) => {
    if (call !== ADD) return undefined;
    state.claude = { ...OURS };
    return failed;
  });
  assert.deepEqual(addedWithError.result, { state: 'same' });
});

test('cerrar entre quitar y agregar deja terminar la actualización y no empieza otra', async () => {
  const state = fake();
  state.claude = { ...PREVIOUS };
  const connections = new Connections(wanted, state.io);
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  state.intercept = (call) => {
    if (call === REMOVE) state.gate = gate;
    return undefined;
  };
  const updating = connections.update('claude-code');
  await until(() => writes(state).length === 2);
  assert.equal(state.claude, null);
  let closed = false;
  const closing = connections.close().then(() => (closed = true));
  await setImmediate();
  assert.equal(closed, false);
  open();
  await closing;
  assert.deepEqual(await updating, { state: 'same' });
  assert.deepEqual(writes(state), [REMOVE, ADD]);
  state.claude = { ...PREVIOUS };
  await assert.rejects(connections.update('claude-code'), /se está cerrando/);
  assert.equal(writes(state).length, 2);
});

test('quitar solo borra la conexión que escribe Salas', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  assert.deepEqual(await connections.remove('codex'), { state: 'absent' });
  assert.deepEqual(writes(state), []);
  state.codex = { url: wanted.url };
  for (const entry of [OURS, PREVIOUS]) {
    state.claude = { ...entry };
    assert.deepEqual(await connections.remove('claude-code'), { state: 'absent' });
  }
  assert.deepEqual(await connections.remove('codex'), { state: 'absent' });
  assert.deepEqual(writes(state), [REMOVE, REMOVE, 'codex mcp remove salas']);
});

test('si el programa no aplica el cambio, lo dice sin repetir su salida', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  state.failWrites = true;
  await assert.rejects(connections.connect('codex'), (error: Error) => /no aplicó el cambio/.test(error.message) && !/secreta/.test(error.message));
  state.codex = { url: wanted.url };
  await assert.rejects(connections.remove('codex'), /no aplicó el cambio/);
});

test('un pedido idéntico en curso se comparte y uno opuesto espera su turno', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  let open = () => {};
  state.gate = new Promise((resolve) => (open = resolve));
  const first = connections.connect('codex');
  const second = connections.connect('codex');
  assert.equal(first, second);
  const removal = connections.remove('codex');
  const lateRead = connections.read('codex');
  assert.notEqual(removal, first);
  open();
  state.gate = null;
  assert.deepEqual(await first, { state: 'same' });
  assert.deepEqual(await removal, { state: 'absent' });
  assert.deepEqual(await lateRead, { state: 'absent' });
  assert.deepEqual(writes(state), ['codex mcp add salas --url http://127.0.0.1:4310/mcp', 'codex mcp remove salas']);
});

test('una lectura pedida después de una escritura no reutiliza la lectura anterior', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  let open = () => {};
  state.gate = new Promise((resolve) => (open = resolve));
  const early = connections.read('codex');
  const write = connections.connect('codex');
  const late = connections.read('codex');
  assert.notEqual(early, late);
  open();
  state.gate = null;
  assert.deepEqual(await early, { state: 'absent' });
  assert.deepEqual(await write, { state: 'same' });
  assert.deepEqual(await late, { state: 'same' });
});

test('un cambio repetido se comparte aunque haya una lectura en el medio', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  let open = () => {};
  state.gate = new Promise((resolve) => (open = resolve));
  state.failWrites = true;
  const first = connections.connect('codex');
  const read = connections.read('codex');
  const repeated = connections.connect('codex');
  assert.equal(first, repeated);
  const removal = connections.remove('codex');
  assert.notEqual(connections.connect('codex'), first);
  open();
  state.gate = null;
  await assert.rejects(first, /no aplicó el cambio/);
  assert.deepEqual(await read, { state: 'absent' });
  assert.deepEqual(await removal, { state: 'absent' });
});

test('el ejecutor real separa los programas, no pasa el token y cierra la entrada', async (t) => {
  const io = nativeConnectionsIO(tempDir(t));
  const saved = { CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, SALAS_TOKEN: process.env.SALAS_TOKEN };
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const script = "process.stdin.resume().on('end', () => { console.log(process.env.SALAS_TOKEN ?? 'sin token'); console.error('aviso'); process.exit(3); })";
  const node = { command: process.execPath, prefix: ['-e', script] };
  process.env.SALAS_TOKEN = 'secreto';
  process.env.CODEX_HOME = 'perfil';
  process.env.CLAUDE_CONFIG_DIR = tempDir(t);

  await assert.rejects(io.run(node, [], { adapter: 'codex', writes: false }), /CODEX_HOME no es una ruta completa/);
  const { exitCode, stdout, stderr } = await io.run(node, [], { adapter: 'claude-code', writes: false });
  assert.deepEqual([exitCode, stdout.trim(), stderr.trim()], [3, 'sin token', 'aviso']);
  assert.equal(await io.claudeConfig(), null);

  process.env.CLAUDE_CONFIG_DIR = 'perfil';
  delete process.env.CODEX_HOME;
  await assert.rejects(io.claudeConfig(), /CLAUDE_CONFIG_DIR no es una ruta completa/);
  assert.equal((await io.run(node, [], { adapter: 'codex', writes: false })).exitCode, 3);
});

test('una escritura termina aunque el programa imprima de más', async (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'termino.txt');
  const script = "process.stdout.write('x'.repeat(1_200_000), () => { require('node:fs').writeFileSync(process.argv[1], process.env.SALAS_TOKEN ?? 'sin token'); })";
  const saved = process.env.SALAS_TOKEN;
  t.after(() => {
    if (saved === undefined) delete process.env.SALAS_TOKEN;
    else process.env.SALAS_TOKEN = saved;
  });
  process.env.SALAS_TOKEN = 'secreto';
  const io = nativeConnectionsIO(join(dir, 'trabajo'));
  const node = { command: process.execPath, prefix: ['-e', script] };
  assert.equal((await io.run(node, [file], { adapter: 'codex', writes: true })).exitCode, 0);
  assert.equal(readFileSync(file, 'utf8'), 'sin token');
  await assert.rejects(io.run({ command: join(dir, 'no-existe.exe'), prefix: [] }, [], { adapter: 'codex', writes: true }), /ENOENT/);
});

test('cerrar espera la escritura en curso y descarta la que no empezó', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  let open = () => {};
  state.gate = new Promise((resolve) => (open = resolve));
  const writing = connections.connect('claude-code');
  await until(() => writes(state).length === 1);
  const waiting = connections.remove('claude-code');
  let closed = false;
  const closing = connections.close().then(() => (closed = true));
  await setImmediate();
  assert.equal(closed, false);
  open();
  state.gate = null;
  await closing;
  assert.deepEqual(await writing, { state: 'same' });
  await assert.rejects(waiting, /se está cerrando/);
  assert.equal(writes(state).length, 1);
});

test('cerrar no queda esperando para siempre un programa colgado', async () => {
  const state = fake();
  const connections = new Connections(wanted, state.io);
  state.gate = new Promise(() => {});
  void connections.connect('claude-code');
  await until(() => writes(state).length === 1);
  await connections.close(20);
});
