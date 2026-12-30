import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import manifest from '../package.json' with { type: 'json' };
import { MAX_RESPONSE_BYTES, sizeOf } from '../src/server/response.ts';
import { texts } from '../src/shared/texts/index.ts';
import { startApp, until } from './helpers.ts';

type Json = Record<string, any>;

async function post(origin: string, headers: Record<string, string>, message: Json, signal?: AbortSignal) {
  return fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...message }),
    ...(signal && { signal }),
  });
}

function parseResult(text: string): Json {
  const data = text.startsWith('{') ? text : /^data: (\{.*)$/m.exec(text)![1]!;
  return JSON.parse(data).result;
}

async function setUp(t: TestContext) {
  const app = await startApp(t);
  const room = app.rooms.create('Pruebas');
  const addAgent = (name: string) => {
    const { token } = app.agents.create(name);
    const call = async (tool: string, args: Json = {}, signal?: AbortSignal) => {
      const response = await post(
        app.origin,
        { Authorization: `Bearer ${token}` },
        { method: 'tools/call', params: { name: tool, arguments: { room: room.id, ...args } } },
        signal,
      );
      const { content, isError } = parseResult(await response.text());
      return isError ? { error: content[0].text as string } : (JSON.parse(content[0].text) as Json);
    };
    return { id: app.agents.idByToken(token)!, token, call };
  };
  const say = (body: string) =>
    app.rooms.postMessage({ roomId: room.id, author: 'human', body, clientId: crypto.randomUUID() }).event;
  return { ...app, room, addAgent, say };
}

const bodies = (page: Json) => page.events.map((event: Json) => event.body).filter(Boolean);

test('rechaza un token inválido, admite que falte Origin y rechaza uno ajeno', async (t) => {
  const { origin, addAgent } = await setUp(t);
  const { token } = addAgent('Claude');
  const status = async (headers: Record<string, string>) =>
    (await post(origin, headers, { method: 'tools/list' })).status;
  const Authorization = `Bearer ${token}`;

  assert.equal(await status({}), 200);
  assert.equal(await status({ Origin: 'http://otra-web.example' }), 403);
  assert.equal(await status({ Authorization: 'Basic abc' }), 401);
  assert.equal(await status({ Authorization: 'Bearer otro' }), 401);
  assert.equal(await status({ Authorization }), 200);
  assert.equal(await status({ Authorization, Origin: origin }), 200);
  assert.equal(await status({ Authorization, Origin: 'http://otra-web.example' }), 403);
});

test('el servidor informa la versión de la app', async (t) => {
  const { origin } = await setUp(t);
  const params = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'pruebas', version: '1' } };
  const { serverInfo } = parseResult(await (await post(origin, {}, { method: 'initialize', params })).text());
  assert.deepEqual(serverInfo, { name: 'salas', version: manifest.version });
});

test('el token de un agente no reemplaza el control de origen de la API', async (t) => {
  const { app, host, addAgent } = await setUp(t);
  const response = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: { host, authorization: `Bearer ${addAgent('Claude').token}` },
    payload: { name: 'x' },
  });
  assert.equal(response.statusCode, 403);
});

test('un agente entra, lee y responde con su propia identidad', async (t) => {
  const { rooms, room, addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  assert.match((await claude.call('read')).error, /room_join/);
  say('hola @claude, ¿estás?');

  const joined = await claude.call('room_join', { room: 'pruebas' });
  assert.equal(joined.room.id, room.id);
  assert.equal(joined.you, 'Claude');
  assert.deepEqual(joined.participants, [
    { name: 'Nico', kind: 'user' },
    { name: 'Claude', kind: 'agent' },
  ]);
  await claude.call('room_join');
  assert.equal(rooms.eventsSince(room.id, 0).filter((event) => event.type === 'join').length, 2);

  assert.deepEqual(bodies(await claude.call('read')), ['hola @claude, ¿estás?']);
  assert.deepEqual((await claude.call('read')).events, []);

  say('@Claude ahora sí');
  await claude.call('read');
  const sent = await claude.call('send', { body: 'acá estoy @Nico' });
  const event = rooms.eventsSince(room.id, 0).at(-1)!;
  assert.deepEqual([event.seq, event.author, event.mentions], [sent.seq, claude.id, ['human']]);
});

test('una sala inexistente o repetida devuelve las opciones', async (t) => {
  const { rooms, room, addAgent } = await setUp(t);
  const claude = addAgent('Claude');
  assert.match((await claude.call('room_join', { room: 'nada' })).error, new RegExp(room.id));
  const twin = rooms.create('Pruebas');
  const { error } = await claude.call('room_join', { room: 'Pruebas' });
  assert.match(error, /varias/);
  assert.ok(error.includes(room.id) && error.includes(twin.id));
});

test('una respuesta perdida se recupera con since sin mover el cursor', async (t) => {
  const { addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  const { next_cursor: received } = await claude.call('read');
  say('uno');
  say('dos');
  await claude.call('read');

  assert.deepEqual(bodies(await claude.call('read', { since: received })), ['uno', 'dos']);
  assert.deepEqual((await claude.call('read')).events, []);
  const future = await claude.call('read', { since: 999_999 });
  assert.deepEqual(future.events, []);
  say('tres');
  assert.deepEqual(bodies(await claude.call('read')), ['tres']);
});

test('lee por partes, sin trabarse con un mensaje enorme', async (t) => {
  const { addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  await claude.call('read');
  const sent = ['a', 'b'.repeat(100_000), 'c', 'd'.repeat(30_000), 'e'.repeat(30_000)];
  sent.forEach(say);

  const received: string[] = [];
  let pages = 0;
  for (let more = true; more; pages++) {
    const page = await claude.call('read');
    received.push(...bodies(page));
    more = page.has_more;
  }
  assert.deepEqual(received, sent);
  assert.equal(pages, 4);
});

test('una página del historial nunca pasa de lo que Codex muestra entero', async (t) => {
  const { addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  await claude.call('read');
  const sent = Array.from({ length: 60 }, (_, index) => `${index} ${'"ñ"\n'.repeat(300)}`);
  sent.forEach(say);
  const received: string[] = [];
  for (let more = true; more; ) {
    const page = await claude.call('read');
    assert.ok(sizeOf(page) <= MAX_RESPONSE_BYTES, String(sizeOf(page)));
    received.push(...bodies(page));
    more = page.has_more;
  }
  assert.deepEqual(received, sent);
});

test('wait devuelve enseguida lo que ya estaba pendiente', async (t) => {
  const { addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  say('@Claude antes de esperar');
  assert.deepEqual(bodies(await claude.call('wait')), ['@Claude antes de esperar']);
});

test('wait ignora lo propio, despierta con lo ajeno y vence vacío', async (t) => {
  const { addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  say('@Claude hola');
  await claude.call('read');

  let finished = false;
  const waiting = claude.call('wait', { timeout: 5 }).finally(() => (finished = true));
  await claude.call('send', { body: 'propio' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(finished, false);
  say('@Claude ajeno');
  assert.deepEqual(bodies(await waiting), ['propio', '@Claude ajeno']);
  assert.deepEqual((await claude.call('wait', { timeout: 0.05 })).events, []);
});

test('wait espera 50 segundos si no se pide otra cosa, y hasta 10 minutos si se pide', async (t) => {
  const { rooms, addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  const spy = t.mock.method(rooms, 'waitForUnread');
  say('@Claude uno');
  await claude.call('wait');
  say('@Claude dos');
  await claude.call('wait', { timeout: 600 });
  assert.deepEqual(spy.mock.calls.map((call) => call.arguments[2]), [50_000, 600_000]);
  assert.match((await claude.call('wait', { timeout: 601 })).error, /timeout/);
  assert.equal(spy.mock.callCount(), 2);
});

test('wait no pasa de la hora que se pide en until, y dice cuándo se cumplió', async (t) => {
  const { rooms, addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  await claude.call('read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const askedFor = () => spy.mock.calls.at(-1)!.arguments[2];
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const at = new Date(Date.now() + 80).toISOString();
  assert.deepEqual([(await claude.call('wait', { timeout: 0.05, until: at })).reason, askedFor()], [undefined, 50]);
  assert.deepEqual([(await claude.call('wait', { until: at })).reason, askedFor()], ['timeout', 80]);
  t.mock.timers.tick(100);
  assert.deepEqual([(await claude.call('wait', { until: at })).reason, askedFor()], ['timeout', 0]);
  say('@Claude hola');
  const called = await claude.call('wait', { until: at });
  assert.deepEqual([bodies(called), called.reason], [['@Claude hola'], undefined]);
  assert.match((await claude.call('wait', { until: 'mañana' })).error, /until/);
});

test('dos esperas del mismo agente no repiten ni pierden mensajes', async (t) => {
  const { addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  await claude.call('read');
  const waits = [claude.call('wait', { timeout: 5 }), claude.call('wait', { timeout: 5 })];
  await new Promise((resolve) => setTimeout(resolve, 50));
  say('@Claude uno');
  await Promise.race(waits);
  say('@Claude dos');
  assert.deepEqual((await Promise.all(waits)).flatMap(bodies).sort(), ['@Claude dos', '@Claude uno']);
});

test('cancelar una espera no marca nada como leído', async (t) => {
  const { rooms, room, addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  await claude.call('read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const controller = new AbortController();
  const waiting = claude.call('wait', { timeout: 600 }, controller.signal).catch((error: Error) => error.name);
  await until(() => spy.mock.callCount() === 1);
  controller.abort();
  assert.equal(await waiting, 'AbortError');
  const page = await spy.mock.calls[0]!.result;
  assert.deepEqual(page!.events, []);

  const { seq } = say('después');
  assert.ok(rooms.cursor(room.id, claude.id) < seq);
  assert.deepEqual(bodies(await claude.call('read')), ['después']);
});

test('reintentar un send con el mismo client_id no duplica', async (t) => {
  const { rooms, room, addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  say('@Claude saludá');
  await claude.call('read');
  const first = await claude.call('send', { body: 'hola', client_id: 'x' });
  const retry = await claude.call('send', { body: 'hola', client_id: 'x' });
  assert.equal(first.seq, retry.seq);
  await claude.call('send', { body: 'hola' });
  await claude.call('send', { body: 'hola' });
  assert.equal(rooms.eventsSince(room.id, 0).filter((event) => event.body === 'hola').length, 3);
});

test('las menciones se resuelven igual desde la web y desde MCP', async (t) => {
  const { rooms, room, addAgent, say } = await setUp(t);
  const [jose, gpt] = [addAgent('José'), addAgent('GPT')];
  await jose.call('room_join');
  await gpt.call('room_join');

  assert.deepEqual(say('@GPT, seguí vos. Copia a @jose.').mentions, [gpt.id, jose.id]);
  assert.deepEqual(say(`(@${'José'.normalize('NFD')}) mirá`).mentions, [jose.id]);
  assert.deepEqual(say('correo x@gpt.com, @GPTs y @nadie').mentions, []);

  say('@José presentate');
  await jose.call('read');
  await jose.call('send', { body: 'soy @José', mentions: ['@gpt'] });
  assert.deepEqual(rooms.eventsSince(room.id, 0).at(-1)!.mentions, [gpt.id]);
  assert.equal((await jose.call('send', { body: 'x', mentions: ['Grok'] })).error, '"Grok" no está en la sala. Participantes: Nico, José, GPT.');
  assert.throws(() => rooms.postMessage({ roomId: room.id, author: jose.id, body: 'x', mentions: ['Grok'] }), {
    statusCode: 400,
    code: 'mention_not_in_room',
    values: { name: 'Grok', names: 'Nico, José, GPT' },
  });
});

test('un token renovado deja de aceptar el anterior', async (t) => {
  const { origin, agents, addAgent } = await setUp(t);
  const { token } = addAgent('Claude');
  agents.renewToken('Claude');
  const response = await post(origin, { Authorization: `Bearer ${token}` }, { method: 'tools/list' });
  assert.deepEqual([response.status, await response.json()], [401, { message: 'Token no válido.', code: 'token_invalid' }]);
});

test('renovar el token de un agente deja sin respuesta a su espera abierta', async (t) => {
  const { rooms, agents, addAgent, say } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  await claude.call('read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const waiting = claude.call('wait', { timeout: 5 });
  await until(() => spy.mock.callCount() === 1);

  agents.renewToken('Claude');
  say('@Claude esto ya no es para esa conexión');
  assert.equal((await waiting).error, texts().errors.token_no_longer_valid);
});

test('una espera que vence con el token ya renovado tampoco contesta', async (t) => {
  const { rooms, agents, addAgent } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  await claude.call('read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const waiting = claude.call('wait', { timeout: 1 });
  await until(() => spy.mock.callCount() === 1);

  agents.renewToken('Claude');
  assert.equal((await waiting).error, texts().errors.token_no_longer_valid);
});

test('el servidor cierra aunque haya esperas abiertas', async (t) => {
  const { app, rooms, addAgent } = await setUp(t);
  const claude = addAgent('Claude');
  await claude.call('room_join');
  await claude.call('read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const waiting = claude.call('wait', { timeout: 600 }).catch(() => null);
  await until(() => spy.mock.callCount() === 1);
  const start = Date.now();
  await app.close();
  await waiting;
  assert.ok(Date.now() - start < 2000);
});

test('cambiar el nombre de la sala no corta a un agente que la llama por el nombre', async (t) => {
  const { rooms, room, addAgent, say } = await setUp(t);
  const { call } = addAgent('Claude');
  assert.equal((await call('room_join', { room: 'Pruebas' })).error, undefined);
  const waiting = call('wait', { room: 'Pruebas', timeout: 20 });
  rooms.rename(room.id, 'Otro nombre');
  say('@Claude ¿seguís?');
  assert.ok(bodies(await waiting).includes('@Claude ¿seguís?'));
  assert.equal((await call('send', { room: 'Pruebas', body: 'Sigo.', client_id: 'sigo' })).published, true);
  assert.equal(rooms.eventsSince(room.id, 0).at(-1)!.body, 'Sigo.');
});
