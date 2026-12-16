import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { connect, onEnd, openRooms, tempDir, until } from './helpers.ts';
import { setUp as setUpRoom, type Json } from './moderator-setup.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function setUp(t: TestContext) {
  const started = await setUpRoom(t);
  const { app, host, origin, agents, rooms, room } = started;
  const { token } = agents.create('Externo');
  const external = agents.idByToken(token)!;
  rooms.join(room.id, external);
  const post = (body: string, clientId?: string) =>
    rooms.postMessage({ roomId: room.id, author: external, body, ...(clientId && { clientId }) }).event;
  const act = async (method: 'POST' | 'PATCH', path: string, payload: Json = {}) => {
    const url = `/api/rooms/${room.id}/${path}`;
    return (await app.inject({ method, url, headers: { host, origin }, payload })).statusCode;
  };
  const current = () => rooms.find(room.id);
  return { ...started, external, post, act, current };
}

test('la pausa deja terminar el turno, guarda la cola y no se levanta con un mensaje', async (t) => {
  const { adapter, addAgent, say, act, current, ended, replies, events } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  let finish = () => {};
  adapter.scripts.push(async (turn) => {
    await new Promise<void>((resolve) => (finish = resolve));
    await turn.say('terminé');
  });
  say('@Ana y @Beto hola');
  await until(() => adapter.turns.length === 1);
  assert.equal(await act('POST', 'pause'), 200);
  assert.equal(await act('POST', 'pause'), 200);
  finish();
  await ended(1);
  say('mientras tanto');
  await settle();
  assert.deepEqual(replies(), ['terminé']);
  assert.equal(current().paused, true);

  await act('POST', 'resume');
  await ended(2);
  assert.equal(adapter.turns.length, 2);
  assert.match(adapter.turns[1]!.request.prompt, /mientras tanto/);
  assert.equal(events('pause').length, 1);
  assert.equal(events('resume').length, 1);
});

test('reanudar no salta el tope, que sigue esperando un mensaje', async (t) => {
  const { adapter, addAgent, say, post, act, status, setRule, events } = await setUp(t);
  addAgent('Ana');
  setRule('maxAgentMessagesPerRound', 1);
  post('uno');
  assert.throws(() => post('dos'), /tope/);
  await act('POST', 'pause');
  await act('POST', 'resume');
  assert.equal(status(), 'limit');
  say('@Ana seguí');
  await until(() => adapter.turns.length === 1);
  assert.equal(events('turn_start').length, 1);
});

test('detener en pausa borra la cola y frena también una sala sin turnos', async (t) => {
  const { adapter, addAgent, say, post, act, status, events } = await setUp(t);
  addAgent('Ana');
  await act('POST', 'pause');
  say('@Ana hola');
  await act('POST', 'stop');
  await act('POST', 'stop');
  assert.equal(events('stop').length, 1);
  await act('POST', 'resume');
  assert.throws(() => post('hola'), /detenida/);
  say('sin mención');
  await settle();
  assert.equal(status(), 'idle');
  assert.equal(adapter.turns.length, 0);
  post('ahora sí');
});

test('detener borra una mención recién llegada', async (t) => {
  const { adapter, moderator, room, addAgent, say } = await setUp(t);
  addAgent('Ana');
  say('@Ana hola');
  moderator.stop(room.id);
  say('sin mención');
  await settle();
  assert.equal(adapter.turns.length, 0);
});

test('cortar un turno sigue con el próximo y no corta otro del mismo agente', async (t) => {
  const { adapter, addAgent, say, act, current, ended, events } = await setUp(t);
  addAgent('Ana');
  adapter.scripts.push((turn) => turn.aborted(), (turn) => turn.aborted());
  say('@Ana uno');
  await until(() => adapter.turns.length === 1);
  say('@Ana dos');
  const first = current().turn!.id;
  await act('POST', `turns/${first}/cut`);
  await ended(1);
  await until(() => adapter.turns.length === 2);
  assert.equal(await act('POST', `turns/${first}/cut`), 200);
  await settle();
  assert.equal(adapter.turns[1]!.signal.aborted, false);
  assert.notEqual(current().turn!.id, first);
  assert.equal(events('turn_end')[0]!.body, 'Cortaste el turno de Ana.');
});

test('un agente en silencio no se despierta y el aviso sale una sola vez', async (t) => {
  const { adapter, addAgent, say, act, current, ended, events } = await setUp(t);
  const ana = addAgent('Ana');
  addAgent('Beto');
  assert.equal(await act('PATCH', `agents/${ana}`, { muted: true }), 200);
  say('@Ana y @Beto hola');
  await ended(1);
  await settle();
  assert.equal(adapter.turns.length, 1);
  assert.deepEqual(events('notice').map((event) => event.body), ['Ana está en silencio: no va a responder.']);
  assert.equal(current().roundMessages, 1);

  await act('PATCH', `agents/${ana}`, { muted: false });
  say('@Ana ahora');
  await ended(2);
});

test('silenciar saca de la cola y deja terminar el turno en curso', async (t) => {
  const { adapter, addAgent, say, act, current, ended, replies } = await setUp(t);
  const ana = addAgent('Ana');
  const beto = addAgent('Beto');
  let finish = () => {};
  adapter.scripts.push(async (turn) => {
    await new Promise<void>((resolve) => (finish = resolve));
    await turn.say('terminé');
  });
  say('@Ana y @Beto hola');
  await until(() => adapter.turns.length === 1);
  await act('PATCH', `agents/${ana}`, { muted: true });
  await act('PATCH', `agents/${beto}`, { muted: true });
  finish();
  await ended(1);
  await settle();
  assert.deepEqual(replies(), ['terminé']);
  assert.equal(adapter.turns.length, 1);
  assert.ok(current().participants.find(({ id }) => id === ana)!.muted);
});

test('con la regla "todos", un mensaje tuyo sin menciones despierta a cada uno', async (t) => {
  const { adapter, addAgent, say, act, ended, replies } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  const carla = addAgent('Carla');
  await act('PATCH', `agents/${carla}`, { muted: true });
  await act('PATCH', 'rules', { responders: 'all' });
  say('hola a todos');
  await ended(2);
  await settle();
  assert.equal(adapter.turns.length, 2);
  say('@Beto solo vos');
  await ended(3);
  await settle();
  assert.equal(replies().length, 3);
});

test('un externo se frena en pausa, en silencio y en el tope, y puede seguir leyendo', async (t) => {
  const { rooms, room, external, post, say, act, current, setRule, events } = await setUp(t);
  const first = post('publicado', 'a');
  await act('POST', 'pause');
  assert.throws(() => post('en pausa', 'b'), /en pausa/);
  assert.equal(post('publicado', 'a').seq, first.seq);
  await act('POST', 'resume');
  post('en pausa', 'b');

  await act('PATCH', `agents/${external}`, { muted: true });
  assert.throws(() => post('callado'), /en silencio/);
  await act('PATCH', `agents/${external}`, { muted: false });

  setRule('maxAgentMessagesPerRound', 3);
  post('tercero');
  assert.throws(() => post('cuarto'), /tope/);
  assert.throws(() => post('quinto'), /tope/);
  assert.equal(current().status, 'limit');
  assert.equal(events('pause').filter((event) => event.author === 'system').length, 1);
  assert.ok(rooms.readUnread(room.id, external).events.length > 0);
  say('sigan');
  post('cuarto');
});

test('el agente que está pensando tiene reservado el último lugar de la ronda', async (t) => {
  const { adapter, addAgent, say, post, current, setRule, ended, replies } = await setUp(t);
  addAgent('Ana');
  setRule('maxAgentMessagesPerRound', 2);
  let finish = () => {};
  adapter.scripts.push(async (turn) => {
    await new Promise<void>((resolve) => (finish = resolve));
    await turn.say('mi respuesta');
  });
  say('@Ana hola');
  await until(() => adapter.turns.length === 1);
  post('uno');
  assert.throws(() => post('dos'), /último lugar/);
  assert.equal(current().status, 'running');
  finish();
  await ended(1);
  assert.deepEqual(replies(), ['uno', 'mi respuesta']);
});

test('los controles no despiertan a un externo que espera, pero los ve al leer', async (t) => {
  const { rooms, room, external, act, say } = await setUp(t);
  rooms.readUnread(room.id, external);
  const wait = rooms.waitForUnread(room.id, external, 3000, new AbortController().signal);
  await act('POST', 'pause');
  await act('PATCH', 'rules', { maxAgentMessagesPerRound: 8 });
  await settle();
  say('hola');
  assert.deepEqual((await wait).events.map((event) => event.type), ['pause', 'rules', 'message']);
});

test('la interfaz recibe la ronda actualizada con cada mensaje', async (t) => {
  const { app, host, post, say } = await setUp(t);
  const tab = await connect(t, app, host);
  post('uno');
  post('dos');
  say('hola');
  const rounds = () => tab.received.flatMap((message) => (message.type === 'room' ? [message.room.roundMessages] : []));
  await until(() => rounds().length === 3);
  assert.deepEqual(rounds(), [1, 2, 0]);
});

test('la API valida los controles y las reglas', async (t) => {
  const { act, current, events } = await setUp(t);
  for (const maxAgentMessagesPerRound of [0, 31, 2.5]) {
    assert.equal(await act('PATCH', 'rules', { maxAgentMessagesPerRound }), 400);
  }
  assert.equal(await act('PATCH', 'rules', { responders: 'nadie' }), 400);
  assert.equal(await act('PATCH', 'agents/human', { muted: true }), 404);
  assert.equal(await act('PATCH', 'agents/otro', { muted: true }), 404);
  assert.equal(await act('PATCH', 'rules', { maxAgentMessagesPerRound: 10 }), 200);
  assert.equal(await act('PATCH', 'rules', { maxAgentMessagesPerRound: 10 }), 200);
  assert.deepEqual(current().rules, { responders: 'mentioned', maxAgentMessagesPerRound: 10 });
  assert.deepEqual(events('rules').map((event) => event.body), ['El tope por ronda pasó de 6 a 10.']);
});

test('una caída en pleno turno conserva la pausa y el silencio', (t) => {
  const dir = tempDir(t);
  const { db, agents, rooms } = openRooms(dir);
  const room = rooms.create('Caída');
  const ana = agents.ensureManaged('Ana', 'claude-code', 'haiku');
  rooms.join(room.id, ana);
  rooms.startTurn(room.id, ana);
  rooms.setPaused(room.id, true);
  rooms.setMuted(room.id, ana, true);
  db.close();

  const reopened = openRooms(dir);
  onEnd(t, () => reopened.db.close());
  reopened.rooms.closeLostTurns();
  const { status, paused, participants } = reopened.rooms.find(room.id);
  assert.deepEqual([status, paused, participants.at(-1)!.muted], ['idle', true, true]);
});

test('el rol vale por sala, llega en el próximo turno y los demás lo ven', async (t) => {
  const { rooms, room, adapter, addAgent, say, act, current, ended, events } = await setUp(t);
  const ana = addAgent('Ana');
  addAgent('Beto');
  const other = rooms.create('Otra');
  addAgent('Ana', other.id);
  say('@Ana hola');
  await ended(1);
  assert.match(adapter.turns[0]!.request.prompt, /No tenés un rol/);

  assert.equal(await act('PATCH', `agents/${ana}`, { role: '  Revisá "todo"  ' }), 200);
  await act('PATCH', `agents/${ana}`, { role: 'Revisá "todo"' });
  assert.equal(current().participants.find(({ id }) => id === ana)!.role, 'Revisá "todo"');
  assert.equal(rooms.find(other.id).participants.find(({ id }) => id === ana)!.role, null);
  assert.deepEqual(events('role').map((event) => event.body), ['Rol de Ana: Revisá "todo"']);
  await settle();
  assert.equal(adapter.turns.length, 1);

  say('@Ana y @Beto sigan');
  await ended(3);
  const [, forAna, forBeto] = adapter.turns.map((turn) => turn.request);
  assert.equal(forAna!.sessionId, 'sesion-1');
  assert.ok(forAna!.prompt.includes(`Tu rol en esta sala, definido por la persona: ${JSON.stringify('Revisá "todo"')}`));
  assert.ok(forBeto!.prompt.includes(`Roles de los demás, definidos por la persona: ${JSON.stringify({ Ana: 'Revisá "todo"' })}`));

  await act('PATCH', `agents/${ana}`, { role: ' ' });
  assert.equal(current().participants.find(({ id }) => id === ana)!.role, null);
  assert.equal(events('role')[1]!.body, 'Ana queda sin rol.');
});

test('la API valida el rol', async (t) => {
  const { addAgent, act } = await setUp(t);
  const ana = addAgent('Ana');
  assert.equal(await act('PATCH', `agents/${ana}`, {}), 400);
  assert.equal(await act('PATCH', `agents/${ana}`, { role: 'x'.repeat(501) }), 400);
  assert.equal(await act('PATCH', 'agents/human', { role: 'Jefe' }), 404);
  assert.equal(await act('PATCH', `agents/${ana}`, { role: null }), 200);
});
