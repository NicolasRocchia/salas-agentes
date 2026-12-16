import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { AdapterEvent, AgentAdapter, TurnRequest, TurnResult } from '../src/server/adapters/adapter.ts';
import { connect, onEnd, openRooms, startApp, tempDir, until } from './helpers.ts';

type Json = Record<string, any>;
type Script = (turn: FakeTurn) => Promise<Partial<TurnResult> | void>;

const OK: TurnResult = { ok: true, exitCode: 0 };

class FakeTurn {
  readonly request: TurnRequest;
  readonly signal: AbortSignal;

  constructor(request: TurnRequest, signal: AbortSignal) {
    this.request = request;
    this.signal = signal;
  }

  async call(tool: string, args: Json): Promise<Json> {
    const response = await fetch(this.request.mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-11-25',
        Authorization: `Bearer ${this.request.token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    });
    if (response.status !== 200) return { status: response.status };
    const text = await response.text();
    const { content, isError } = JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text).result;
    return isError ? { error: content[0].text } : JSON.parse(content[0].text);
  }

  say(body: string) {
    return this.call('send', { body });
  }

  aborted(): Promise<void> {
    return new Promise((resolve) => {
      if (this.signal.aborted) resolve();
      else this.signal.addEventListener('abort', () => resolve());
    });
  }
}

class FakeAdapter implements AgentAdapter {
  readonly id: string;
  inactivityTimeoutMs = 60_000;
  readonly turns: FakeTurn[] = [];
  readonly scripts: Script[] = [];
  beat: number | null = null;

  constructor(id = 'claude-code') {
    this.id = id;
  }

  async detect() {
    return { ok: true as const, version: '1' };
  }

  async *run(request: TurnRequest, signal: AbortSignal): AsyncGenerator<AdapterEvent> {
    const turn = new FakeTurn(request, signal);
    this.turns.push(turn);
    yield { type: 'launched', command: 'falso' };
    const script = this.scripts.shift() ?? ((current) => current.say('listo').then(() => {}));
    const work = script(turn).then((result) => ({ ...OK, ...result }));
    while (this.beat !== null) {
      const pause = new Promise<null>((resolve) => setTimeout(resolve, this.beat!, null));
      if (await Promise.race([work, pause])) break;
      yield { type: 'activity' };
    }
    const result = await work;
    if (!result.sessionLost) yield { type: 'session', sessionId: request.sessionId ?? 'sesion-1' };
    yield { type: 'result', result };
  }
}

async function setUp(t: TestContext) {
  const adapter = new FakeAdapter();
  const codex = new FakeAdapter('codex');
  const started = await startApp(t, [], [adapter, codex]);
  const { rooms, agents, db } = started;
  const room = rooms.create('Pruebas');
  const addAgent = (name: string, roomId = room.id, adapterId = 'claude-code') => {
    const id = agents.ensureManaged(name, adapterId, 'haiku');
    rooms.join(roomId, id);
    return id;
  };
  const say = (body: string, roomId = room.id) =>
    rooms.postMessage({ roomId, author: 'human', body, clientId: crypto.randomUUID() }).event;
  const events = (type: string) => rooms.eventsSince(room.id, 0).filter((event) => event.type === type);
  const replies = () => events('message').filter((event) => event.author !== 'human').map((event) => event.body);
  const status = () => rooms.find(room.id).status;
  const ended = (count: number) => until(() => events('turn_end').length === count);
  const setRule = (rule: string, value: number) =>
    db.prepare('UPDATE rooms SET rules = json_set(rules, ?, ?)').run(`$.${rule}`, value);
  return { ...started, adapter, codex, room, addAgent, say, events, replies, status, ended, setRule };
}

test('una mención despierta al agente, que responde y retoma su sesión', async (t) => {
  const { rooms, room, adapter, addAgent, say, replies, ended, status } = await setUp(t);
  const claude = addAgent('Claude');
  say('esto no despierta a nadie');
  say('@Claude hola');
  await ended(1);
  say('@Claude ¿y ahora?');
  await ended(2);

  assert.deepEqual(replies(), ['listo', 'listo']);
  const [first, second] = adapter.turns.map((turn) => turn.request);
  assert.equal(first!.sessionId, null);
  assert.match(first!.prompt, /esto no despierta a nadie[\s\S]*@Claude hola/);
  assert.equal(second!.sessionId, 'sesion-1');
  assert.match(second!.prompt, /¿y ahora\?/);
  assert.doesNotMatch(second!.prompt, /hola|listo/);
  assert.notEqual(first!.token, second!.token);
  assert.equal(first!.model, 'haiku');
  assert.equal(status(), 'idle');
  assert.equal(rooms.find(room.id).turn, null);
  assert.ok(rooms.cursor(room.id, claude) > 0);
});

test('la interfaz recibe los eventos en orden y ve quién piensa', async (t) => {
  const { app, host, rooms, room, addAgent, say, ended } = await setUp(t);
  const claude = addAgent('Claude');
  const tab = await connect(t, app, host);
  tab.subscribe(room.id);
  await until(() => tab.events().length > 0);
  say('@Claude hola');
  await ended(1);
  await until(() => tab.events().at(-1)?.type === 'turn_end');
  const seqs = tab.events().map((event) => event.seq);
  assert.deepEqual(seqs, seqs.toSorted((a, b) => a - b));
  assert.deepEqual(seqs, rooms.eventsSince(room.id, 0).map((event) => event.seq));
  const turns = tab.received.flatMap((message) => (message.type === 'room' ? [message.room.turn?.agentId] : []));
  assert.ok(turns.includes(claude));
  assert.equal(turns.at(-1), undefined);
});

test('en un turno se publica una sola vez', async (t) => {
  const { adapter, addAgent, say, replies, ended } = await setUp(t);
  addAgent('Claude');
  const results: Json[] = [];
  adapter.scripts.push(async (turn) => {
    for (const body of ['uno', 'uno', 'dos']) results.push(await turn.say(body));
  });
  say('@Claude hola');
  await ended(1);
  assert.deepEqual(replies(), ['uno']);
  assert.equal(results[0]!.seq, results[1]!.seq);
  assert.match(results[2]!.error, /Ya respondiste/);
});

test('el token de un turno no da acceso a otras tools ni sirve al terminar', async (t) => {
  const { adapter, addAgent, say, replies, ended } = await setUp(t);
  addAgent('Claude');
  const tools: unknown[] = [];
  adapter.scripts.push(async (turn) => {
    for (const tool of ['wait', 'room_join']) {
      tools.push(await turn.call(tool, { room: 'Pruebas' }).then((result) => result.error, () => 'falla'));
    }
  });
  say('@Claude hola');
  await ended(1);
  assert.ok(tools.every(Boolean), JSON.stringify(tools));
  assert.deepEqual(await adapter.turns[0]!.say('tarde'), { status: 401 });
  assert.deepEqual(replies(), []);
});

test('un envío que ya pasó la autenticación no se publica si el turno se cerró', async (t) => {
  const { rooms, room, moderator, adapter, addAgent, say, replies, ended } = await setUp(t);
  addAgent('Claude');
  const original = rooms.answerTurn.bind(rooms);
  t.mock.method(rooms, 'answerTurn', (...args: Parameters<typeof original>) => {
    moderator.stop(room.id);
    return original(...args);
  });
  let result: Json = {};
  adapter.scripts.push(async (turn) => {
    result = await turn.say('tarde');
  });
  say('@Claude hola');
  await ended(1);
  assert.match(result.error, /ya terminó/);
  assert.deepEqual(replies(), []);
});

test('lo que llega durante un turno no se ve ahí y despierta otro', async (t) => {
  const { adapter, addAgent, say, events, ended } = await setUp(t);
  addAgent('Claude');
  let seen: Json = {};
  adapter.scripts.push(async (turn) => {
    say('@Claude segunda');
    say('@Claude tercera');
    seen = await turn.call('read', { since: 0 });
    await turn.say('respuesta');
  });
  say('@Claude primera');
  await ended(2);
  assert.doesNotMatch(JSON.stringify(seen), /segunda/);
  assert.match(adapter.turns[1]!.request.prompt, /segunda[\s\S]*tercera/);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(events('turn_start').length, 2);
});

test('los agentes se dan la palabra de a uno hasta el tope, y un mensaje tuyo los reanuda', async (t) => {
  const { adapter, addAgent, say, events, replies, status, setRule } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  setRule('maxAgentMessagesPerRound', 4);
  let running = 0;
  let most = 0;
  for (let index = 0; index < 8; index++) {
    adapter.scripts.push(async (turn) => {
      most = Math.max(most, ++running);
      await turn.say(index % 2 ? '@Ana seguí' : '@Beto seguí');
      running--;
    });
  }
  say('@Ana empezá');
  await until(() => status() === 'paused');
  assert.equal(replies().length, 4);
  assert.equal(most, 1);
  assert.match(events('pause')[0]!.body!, /tope de 4/);

  say('@Ana seguí vos');
  await until(() => replies().length === 8 && status() === 'paused');
});

test('detener corta el turno, vacía la cola y frena la sala hasta que escribas', async (t) => {
  const { app, host, origin, room, adapter, addAgent, say, events, ended, status } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  adapter.scripts.push((turn) => turn.aborted().then(() => ({ ok: false, exitCode: null })));
  say('@Ana y @Beto, hola');
  await until(() => adapter.turns.length === 1);
  const response = await app.inject({
    method: 'POST',
    url: `/api/rooms/${room.id}/stop`,
    headers: { host, origin },
    payload: {},
  });
  assert.equal(response.statusCode, 200);
  await ended(1);
  assert.equal(events('turn_end')[0]!.body, 'Detuviste el turno de Ana.');
  assert.equal(status(), 'stopped');
  assert.equal(adapter.turns.length, 1);

  say('@Beto ahora vos');
  await ended(2);
  assert.equal(status(), 'idle');
});

test('un agente activo no se corta aunque tarde; uno mudo sí, y después vuelve a recibir lo pendiente', async (t) => {
  const { adapter, addAgent, say, events, replies, ended } = await setUp(t);
  addAgent('Claude');
  adapter.inactivityTimeoutMs = 120;
  adapter.beat = 20;
  adapter.scripts.push(async (turn) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await turn.say('tardé pero llegué');
  });
  say('@Claude trabajo largo');
  await ended(1);
  assert.deepEqual(replies(), ['tardé pero llegué']);

  adapter.beat = null;
  adapter.scripts.push((turn) => turn.aborted().then(() => ({ ok: false, exitCode: null })));
  say('@Claude pregunta perdida');
  await ended(2);
  assert.match(events('error')[0]!.body!, /sin dar señales de vida/);
  say('@Claude ¿y?');
  await ended(3);
  assert.match(adapter.turns[2]!.request.prompt, /pregunta perdida/);
});

test('si responde y después falla, no repite el pedido ni muestra un error', async (t) => {
  const { adapter, addAgent, say, events, ended } = await setUp(t);
  addAgent('Claude');
  adapter.scripts.push(async (turn) => {
    await turn.say('listo');
    return { ok: false, error: 'se cayó', exitCode: 1 };
  });
  say('@Claude primera');
  await ended(1);
  assert.deepEqual(events('error'), []);
  say('@Claude segunda');
  await ended(2);
  assert.doesNotMatch(adapter.turns[1]!.request.prompt, /primera/);
});

test('un fallo o un turno sin respuesta se avisan en la sala', async (t) => {
  const { adapter, addAgent, say, events, ended } = await setUp(t);
  addAgent('Claude');
  adapter.scripts.push(async () => ({ ok: false, error: 'Falta iniciar sesión.', exitCode: 1 }), async () => {});
  say('@Claude hola');
  await ended(1);
  assert.equal(events('error')[0]!.body, 'Claude no pudo responder. Falta iniciar sesión.');
  say('@Claude hola');
  await ended(2);
  assert.equal(events('turn_end')[1]!.body, 'Claude terminó su turno sin responder.');
});

test('si la sesión se perdió, empieza otra con el historial y sus propios mensajes', async (t) => {
  const { adapter, addAgent, say, replies, ended } = await setUp(t);
  addAgent('Claude');
  adapter.scripts.push((turn) => turn.say('mi propuesta: Foro').then(() => {}));
  say('@Claude proponé un nombre');
  await ended(1);
  adapter.scripts.push(async () => ({ ok: false, sessionLost: true, exitCode: 1 }));
  say('@Claude ¿cuál era?');
  await ended(2);
  const retry = adapter.turns[2]!.request;
  assert.equal(retry.sessionId, null);
  assert.match(retry.prompt, /proponé un nombre[\s\S]*mi propuesta: Foro[\s\S]*¿cuál era\?/);
  assert.deepEqual(replies(), ['mi propuesta: Foro', 'listo']);
});

test('con mucho pendiente recibe lo último y sabe desde dónde leer el resto', async (t) => {
  const { adapter, addAgent, say, ended } = await setUp(t);
  addAgent('Claude');
  say(`viejo ${'a'.repeat(30_000)}`);
  say(`nuevo ${'b'.repeat(30_000)}`);
  let page: Json = {};
  adapter.scripts.push(async (turn) => {
    page = await turn.call('read', { since: 0 });
    await turn.say('listo');
  });
  say('@Claude resumí');
  await ended(1);
  const { prompt } = adapter.turns[0]!.request;
  assert.match(prompt, /since: 0/);
  assert.match(prompt, /nuevo[\s\S]*resumí/);
  assert.doesNotMatch(prompt, /viejo/);
  assert.match(JSON.stringify(page.events), /viejo/);
  assert.equal(page.has_more, true);
});

test('cada agente corre con su propio adaptador y se pasan la palabra', async (t) => {
  const { room, adapter, codex, addAgent, say, replies, ended } = await setUp(t);
  addAgent('Claude');
  addAgent('GPT', room.id, 'codex');
  adapter.scripts.push((turn) => turn.say('@GPT ¿qué opinás?').then(() => {}));
  codex.scripts.push((turn) => turn.say('de acuerdo').then(() => {}));
  say('@Claude empezá');
  await ended(2);
  assert.deepEqual(replies(), ['@GPT ¿qué opinás?', 'de acuerdo']);
  assert.deepEqual([adapter.turns.length, codex.turns.length], [1, 1]);
  assert.match(codex.turns[0]!.request.prompt, /"name":"Claude","kind":"agent"/);
});

test('dos salas tienen turnos a la vez', async (t) => {
  const { rooms, adapter, addAgent, say } = await setUp(t);
  addAgent('Claude');
  const other = rooms.create('Otra');
  addAgent('Claude', other.id);
  const both = () => until(() => adapter.turns.length === 2);
  adapter.scripts.push(both, both);
  say('@Claude hola');
  say('@Claude hola', other.id);
  await both();
});

test('los eventos de turno no despiertan a un agente externo', async (t) => {
  const { rooms, room, agents, adapter, addAgent, say, ended } = await setUp(t);
  addAgent('Claude');
  const external = agents.idByToken(agents.create('GPT').token)!;
  rooms.join(room.id, external);
  say('@Claude hola');
  adapter.scripts.push(async () => {
    rooms.readUnread(room.id, external);
  });
  await ended(1);
  assert.equal(rooms.unreadFromOthers(room.id, external), 0);
});

test('al cerrar, corta el turno, lo registra y no inicia otro', async (t) => {
  const { app, adapter, addAgent, say, events, status } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  adapter.scripts.push((turn) => turn.aborted().then(() => ({ ok: false, exitCode: null })));
  say('@Ana y @Beto, hola');
  await until(() => adapter.turns.length === 1);
  await app.close();
  assert.match(events('turn_end')[0]!.body!, /Ana se interrumpió/);
  assert.equal(adapter.turns.length, 1);
  assert.equal(status(), 'idle');
});

test('un turno que quedó abierto por una caída se cierra al arrancar', (t) => {
  const dir = tempDir(t);
  const first = openRooms(dir);
  const room = first.rooms.create('Pruebas');
  const claude = first.agents.ensureManaged('Claude', 'claude-code', 'haiku');
  first.rooms.join(room.id, claude);
  first.rooms.startTurn(room.id, claude);
  first.db.close();

  const { db, rooms } = openRooms(dir);
  onEnd(t, () => db.close());
  assert.equal(rooms.find(room.id).status, 'running');
  rooms.closeLostTurns();
  rooms.closeLostTurns();
  const ends = rooms.eventsSince(room.id, 0).filter((event) => event.type === 'turn_end');
  assert.deepEqual(ends.map((event) => event.body), [
    'El turno de Claude se interrumpió porque la app se cerró.',
  ]);
  assert.equal(rooms.find(room.id).status, 'idle');
});

test('la API suma un agente, lo reutiliza y rechaza datos no válidos', async (t) => {
  const { app, host, origin, room, agents } = await setUp(t);
  agents.create('Externo');
  const add = (payload: Json) =>
    app.inject({ method: 'POST', url: `/api/rooms/${room.id}/agents`, headers: { host, origin }, payload });
  assert.equal((await add({ name: 'Claude', adapter: 'claude-code', model: 'sonnet' })).statusCode, 200);
  const again = (await add({ name: 'claude', adapter: 'claude-code', model: 'opus' })).json();
  assert.deepEqual(
    again.participants.map(({ name, model }: Json) => [name, model]),
    [['Nico', null], ['Claude', 'opus']],
  );
  const statuses = [];
  for (const payload of [
    { name: 'GPT', adapter: 'codex', model: 'gpt-6-astra' },
    { name: 'Claude', adapter: 'codex', model: 'gpt-6-astra' },
    { name: 'Externo', adapter: 'claude-code', model: 'opus' },
    { name: 'Con espacio', adapter: 'claude-code', model: 'opus' },
    { name: 'Otro', adapter: 'codex', model: 'opus' },
    { name: 'Otro', adapter: 'claude-code', model: 'toString' },
    { name: 'Otro', adapter: 'external', model: 'opus' },
  ]) {
    statuses.push((await add(payload)).statusCode);
  }
  assert.deepEqual(statuses, [200, 409, 409, 400, 400, 400, 400]);
});

test('la base de una versión anterior conserva sus salas', (t) => {
  const dir = tempDir(t);
  const { db, rooms } = openRooms(dir);
  const room = rooms.create('Vieja');
  db.exec(`ALTER TABLE agents DROP COLUMN model;
    PRAGMA user_version = 1;`);
  db.close();
  const reopened = openRooms(dir);
  onEnd(t, () => reopened.db.close());
  assert.deepEqual(reopened.rooms.list(), [room]);
  assert.equal(join(dir, 'salas', room.id), reopened.rooms.workdir(room.id));
});
