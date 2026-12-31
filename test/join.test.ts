import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { texts } from '../src/shared/texts/index.ts';
import { connect, startApp, until } from './helpers.ts';
import { setUp as setUpTurns } from './moderator-setup.ts';

type Json = Record<string, any>;

async function setUp(t: TestContext) {
  const app = await startApp(t);
  const room = app.rooms.create('Pruebas');
  const call = async (tool: string, args: Json = {}, token?: string): Promise<Json> => {
    const response = await fetch(`${app.origin}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-11-25',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: tool, arguments: { ...(tool !== 'rooms_list' && { room: room.id }), ...args } },
      }),
    });
    const text = await response.text();
    const { content, isError } = JSON.parse(text.startsWith('{') ? text : /^data: (\{.*)$/m.exec(text)![1]!).result;
    return isError ? { error: content[0].text } : JSON.parse(content[0].text);
  };
  const enter = async (name: string) => {
    const { key } = await call('room_join', { name });
    const id = app.agents.idByToken(key)!;
    return { id, key: key as string, call: (tool: string, args: Json = {}) => call(tool, { key, ...args }) };
  };
  const say = (body: string, blind = false) =>
    app.rooms.postMessage({ roomId: room.id, author: 'human', body, clientId: crypto.randomUUID(), blind }).event;
  const manage = (name: string) => {
    const id = app.agents.ensureManaged(name, 'claude-code', 'sonnet');
    app.rooms.join(room.id, id);
    return id;
  };
  const remove = (agentId: string) =>
    app.app.inject({
      method: 'DELETE',
      url: `/api/rooms/${room.id}/agents/${agentId}`,
      headers: { host: app.host, origin: app.origin },
    });
  const names = () => app.rooms.find(room.id).participants.map(({ name }) => name);
  const agentCount = () => app.db.prepare('SELECT COUNT(*) AS total FROM agents').get()!.total;
  return { ...app, room, call, enter, say, manage, remove, names, agentCount };
}

test('dos chats entran sin token, cada uno con su nombre, y no se mezclan', async (t) => {
  const { room, call, enter, say } = await setUp(t);
  assert.deepEqual((await call('rooms_list')).rooms.map(({ id }: Json) => id), [room.id]);
  const ana = await enter('Revisora');
  const beto = await enter('Tester');
  assert.notEqual(ana.key, beto.key);
  say('@Revisora saludá');
  await ana.call('read');
  await beto.call('read');
  await ana.call('send', { body: 'Hola @Tester' });
  const { events } = await beto.call('wait', { timeout: 5 });
  assert.deepEqual(events.map(({ from, mentions_you }: Json) => [from.name, from.you, mentions_you]), [['Revisora', undefined, true]]);
  const own = (await ana.call('read', { since: 0 })).events.at(-1);
  assert.equal(own.from.you, true);
});

test('a una sala archivada no se entra ni se la ve en la lista, y otra puede usar su nombre', async (t) => {
  const { room, rooms, moderator, call, names } = await setUp(t);
  moderator.archive(room.id);
  assert.deepEqual((await call('rooms_list')).rooms, []);
  assert.equal((await call('room_join', { name: 'Revisora' })).error, texts().errors.room_archived);
  assert.deepEqual(names(), ['Nico']);

  const next = rooms.create(room.name);
  assert.deepEqual((await call('rooms_list')).rooms.map(({ id }: Json) => id), [next.id]);
  assert.equal((await call('room_join', { room: room.name, name: 'Revisora' })).error, undefined);
  assert.equal(rooms.find(next.id).participants.length, 2);
});

test('la key no queda guardada, ni aparece en los errores o en el registro', async (t) => {
  const { db, enter, remove } = await setUp(t);
  const logged = t.mock.method(console, 'error', () => {});
  const ana = await enter('Revisor');
  await ana.call('send', { body: 'Hola' });
  const errors = [
    await ana.call('room_join', { name: 'Otro' }),
    await ana.call('send', { body: 'Hola', mentions: ['Nadie'] }),
    await ana.call('read', { room: 'no existe' }),
  ];
  await remove(ana.id);
  errors.push(await ana.call('read'));
  assert.ok(errors.every(({ error }) => error));
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all();
  const rows = tables.map(({ name }) => db.prepare(`SELECT * FROM "${name}"`).all());
  assert.ok(!JSON.stringify([rows, errors, logged.mock.calls.map((each) => each.arguments)]).includes(ana.key));
});

test('un nombre ocupado se rechaza con una alternativa libre', async (t) => {
  const { call, enter, manage, agentCount } = await setUp(t);
  manage('Claude');
  await enter('Revisor');
  await enter('Revisor-2');
  await enter('x'.repeat(32));
  const before = agentCount();
  assert.equal((await call('room_join', { name: 'revisor' })).error, 'Ya existe "Revisor". Elegí otro nombre, por ejemplo "revisor-3".');
  assert.match((await call('room_join', { name: 'x'.repeat(32) })).error, new RegExp(`"${'x'.repeat(30)}-2"`));
  for (const name of ['claude', 'Nico', 'sistema']) {
    assert.match((await call('room_join', { name })).error, /Ya existe/);
  }
  assert.match((await call('room_join', { name: 'Ana María' })).error, /sin espacios/);
  assert.equal((await call('room_join')).error, texts().errors.join_name_missing);
  assert.equal(agentCount(), before);
});

test('si la sala está completa no queda un agente suelto', async (t) => {
  const { call, enter, manage, remove, agentCount } = await setUp(t);
  const first = await enter('A0');
  for (let index = 1; index < 10; index++) await enter(`A${index}`);
  const before = agentCount();
  assert.match((await call('room_join', { name: 'Otro' })).error, /ya tiene 10/);
  assert.equal(agentCount(), before);
  manage('Claude');
  await remove(first.id);
  assert.ok((await call('room_join', { name: 'Otro' })).key);
  assert.match((await first.call('room_join')).error, /ya tiene 10/);
});

test('sin una key válida no se lee ni se publica', async (t) => {
  const { call, enter, agents } = await setUp(t);
  const ana = await enter('Ana');
  const tools: [string, Json][] = [
    ['read', {}],
    ['wait', { timeout: 0 }],
    ['send', { body: 'x' }],
    ['doc_read', {}],
    ['doc_patch', { section: 'A', content: 'x', reason: 'x' }],
    ['room_leave', {}],
  ];
  for (const [tool, args] of tools) {
    assert.equal((await call(tool, args)).error, texts().errors.key_missing, tool);
    assert.equal((await call(tool, { ...args, key: `${ana.key}x` })).error, texts().errors.key_invalid, tool);
  }
  const { token } = agents.create('Terminal');
  assert.equal((await call('read', { key: ana.key }, token)).error, texts().errors.key_other_agent);
});

test('un agente con token propio sigue entrando sin key y conserva su nombre', async (t) => {
  const { call, agents, say } = await setUp(t);
  const { token } = agents.create('Terminal');
  assert.match((await call('room_join', { name: 'Terminal' })).error, /Ya existe/);
  const joined = await call('room_join', {}, token);
  assert.deepEqual([joined.you, joined.key], ['Terminal', undefined]);
  say('@Terminal hola');
  await call('read', {}, token);
  assert.ok((await call('send', { body: 'Hola' }, token)).seq);
});

test('con la misma key entra a otra sala sin cambiar de nombre', async (t) => {
  const { rooms, enter } = await setUp(t);
  const other = rooms.create('Otra');
  const ana = await enter('Ana');
  assert.equal((await ana.call('room_join', { room: other.id, name: 'Beto' })).error, 'Ya sos Ana: entrá sin name.');
  const joined = await ana.call('room_join', { room: other.id, name: 'ana' });
  assert.deepEqual([joined.you, joined.key], ['Ana', undefined]);
});

test('quitar a un agente termina su espera, y puede volver donde estaba', async (t) => {
  const { rooms, room, enter, say, remove, names } = await setUp(t);
  const ana = await enter('Ana');
  await ana.call('read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const waiting = ana.call('wait', { timeout: 600 });
  await until(() => spy.mock.callCount() === 1);
  const response = await remove(ana.id);
  assert.equal(response.statusCode, 200);
  const own = await remove('human');
  assert.deepEqual([own.statusCode, own.json()], [409, { message: texts().errors.person_cannot_leave, code: 'person_cannot_leave' }]);
  assert.equal((await waiting).error, texts().errors.room_left);
  assert.deepEqual(names(), ['Nico']);
  assert.equal((await ana.call('send', { body: 'x' })).error, texts().errors.room_left);
  const { type, author, body } = rooms.eventsSince(room.id, 0).at(-1)!;
  assert.deepEqual([type, author, body], ['leave', 'human', 'Ana queda fuera de la sala.']);

  say('Mientras no estabas');
  await ana.call('room_join');
  assert.deepEqual(names(), ['Nico', 'Ana']);
  const { events } = await ana.call('read');
  assert.deepEqual(events.map((event: Json) => event.type), ['leave', 'message', 'join']);
});

test('renovar la credencial de un agente que entró solo deja sin respuesta a su espera abierta, y la lee con la nueva', async (t) => {
  const { rooms, agents, enter, call, say } = await setUp(t);
  const ana = await enter('Ana');
  await ana.call('read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const waiting = ana.call('wait', { timeout: 5 });
  await until(() => spy.mock.callCount() === 1);

  const { token: key } = agents.renewToken('Ana');
  say('@Ana esto ya no es para esa conexión');
  assert.equal((await waiting).error, texts().errors.key_invalid);
  const { events } = await call('read', { key });
  assert.deepEqual(events.map(({ body }: Json) => body), ['@Ana esto ya no es para esa conexión']);
});

test('una espera que vence con la key ya renovada tampoco contesta', async (t) => {
  const { rooms, agents, enter } = await setUp(t);
  const ana = await enter('Ana');
  await ana.call('read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const waiting = ana.call('wait', { timeout: 1 });
  await until(() => spy.mock.callCount() === 1);

  agents.renewToken('Ana');
  assert.equal((await waiting).error, texts().errors.key_invalid);
});

test('volver enseguida no revive la espera anterior ni pierde mensajes', async (t) => {
  const { rooms, room, enter, say } = await setUp(t);
  const ana = await enter('Ana');
  await ana.call('read');
  const spy = t.mock.method(rooms, 'waitForUnread');
  const old = ana.call('wait', { timeout: 600 });
  await until(() => spy.mock.callCount() === 1);
  rooms.leave(room.id, ana.id, 'human');
  rooms.join(room.id, ana.id);
  say('@Ana para la espera nueva');
  assert.equal((await old).error, texts().errors.room_left);
  const { events } = await ana.call('wait', { timeout: 5 });
  assert.deepEqual(events.map(({ type }: Json) => type), ['leave', 'join', 'message']);
});

test('salir y volver no levanta el silencio', async (t) => {
  const { rooms, room, enter } = await setUp(t);
  const ana = await enter('Ana');
  rooms.setMuted(room.id, ana.id, true);
  await ana.call('room_leave');
  assert.equal((await ana.call('room_join')).muted, true);
  assert.match((await ana.call('send', { body: 'x' })).error, /silencio/);
});

test('se quita a cualquier agente, también a uno que lanza la app, pero no a la persona', async (t) => {
  const { manage, remove, names } = await setUp(t);
  const claude = manage('Claude');
  assert.equal((await remove('human')).statusCode, 409);
  assert.equal((await remove('nadie')).statusCode, 404);
  assert.equal((await remove(claude)).statusCode, 200);
  assert.deepEqual(names(), ['Nico']);
  manage('Claude');
  assert.deepEqual(names(), ['Nico', 'Claude']);
});

test('mencionar a quien ya salió no convoca a los demás', async (t) => {
  const { rooms, room, agents, adapter, addAgent, say, ended } = await setUpTurns(t);
  addAgent('Claude');
  addAgent('Codex');
  rooms.setRules(room.id, { responders: 'all' });
  const { id } = agents.create('Ana');
  rooms.join(room.id, id);
  rooms.leave(room.id, id, 'human');
  const before = rooms.eventsSince(room.id, 0).length;
  const blind = { roomId: room.id, author: 'human', body: '@Ana ¿qué opinás?', blind: true };
  const gone = { statusCode: 409, code: 'mention_gone', values: { name: 'Ana' }, message: 'Ana ya no está en la sala. Si querés escribir su nombre, sacale el @.' };
  assert.throws(() => say('@ana revisá esto'), gone);
  assert.throws(() => rooms.postMessage(blind), gone);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(rooms.eventsSince(room.id, 0).length, before);
  assert.deepEqual([adapter.turns.length, rooms.find(room.id).blind], [0, null]);

  say('Ana ya había opinado');
  await ended(2);
  assert.equal(adapter.turns.length, 2);
});

test('solo frena una mención real a quien ya salió', async (t) => {
  const { enter, say, remove } = await setUp(t);
  const types = await enter('Types');
  const beto = await enter('Beto');
  await remove(types.id);
  for (const body of ['Actualizá @types/node', 'Usá `@Types` acá', '```ts\n@Types()\nclass A {}\n```', 'Literal \\@Types', 'x@types.com']) {
    assert.ok(say(body).seq, body);
  }
  for (const body of ['@Types, mirá', '`código` y @types', '@Beto/@Types', 'sin cerrar ` @Types']) {
    assert.throws(() => say(body), /Types ya no está/, body);
  }
  assert.deepEqual(say('@Beto/@Nadie').mentions, [beto.id]);
  await beto.call('read');
  assert.ok((await beto.call('send', { body: 'Coincido con @Types' })).seq);
});

test('el historial y el documento conservan el nombre de quien salió', async (t) => {
  const { documents, room, enter, say, remove } = await setUp(t);
  const ana = await enter('Ana');
  const beto = await enter('Beto');
  say('@Ana anotá los riesgos');
  await ana.call('doc_patch', { section: 'Riesgos', content: 'Uno', reason: 'Primera versión' });
  say('Hola @Ana');
  await remove(ana.id);
  assert.equal(documents.view(room.id).sections[0]!.authorName, 'Ana');
  const { events } = await beto.call('read', { since: 0 });
  assert.deepEqual(events.find((event: Json) => event.mentions).mentions, ['Ana']);
});

test('la sala muestra quién escucha, sin eventos nuevos ni despertar a nadie', async (t) => {
  const { app, host, rooms, room, enter, remove } = await setUp(t);
  const ana = await enter('Ana');
  const beto = await enter('Beto');
  const presence = (id: string) => rooms.find(room.id).participants.find((each) => each.id === id)!.presence!;
  assert.equal(presence(ana.id).waiting, false);
  assert.ok(presence(ana.id).lastContactAt);
  await ana.call('read');
  assert.equal(presence(ana.id).waiting, false);
  assert.ok(presence(ana.id).lastContactAt);

  const tab = await connect(t, app, host);
  const before = rooms.eventsSince(room.id, 0).length;
  const first = ana.call('wait', { timeout: 0.3 });
  const second = ana.call('wait', { timeout: 0.9 });
  await until(() => presence(ana.id).waiting);
  await first;
  assert.equal(presence(ana.id).waiting, true);
  await second;
  assert.equal(presence(ana.id).waiting, false);
  assert.equal(rooms.eventsSince(room.id, 0).length, before);
  const published = tab.received.filter((message) => message.type === 'room').length;
  t.diagnostic(`salas publicadas por dos esperas: ${published}`);

  const waiting = beto.call('wait');
  await until(() => presence(beto.id).waiting);
  await remove(beto.id);
  assert.match((await waiting).error, /Ya no estás/);
  await beto.call('room_join');
  assert.equal(presence(beto.id).waiting, false);
  assert.ok(presence(beto.id).lastContactAt);
});

test('room_join dice que la sala no tiene tope', async (t) => {
  const { rooms, room, call } = await setUp(t);
  assert.equal((await call('room_join', { name: 'Ana' })).rules.max_agent_messages_per_round, 6);
  rooms.setRules(room.id, { unlimited: true });
  assert.equal((await call('room_join', { name: 'Beto' })).rules.max_agent_messages_per_round, null);
});
