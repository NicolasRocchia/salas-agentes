import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { connect, onEnd, openRooms, tempDir, until } from './helpers.ts';
import type { Rooms } from '../src/server/rooms.ts';
import { setUp as setUpRoom, type Json } from './moderator-setup.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function setUp(t: TestContext, windowKey?: string) {
  const started = await setUpRoom(t, windowKey);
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
  say('@Externo hola');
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
  say('@Externo hola');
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

test('con la regla "todos", un mensaje tuyo despierta a cada uno, y si mencionás a alguien responde solo ese', async (t) => {
  const { adapter, addAgent, say, act, ended, events } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  const carla = addAgent('Carla');
  await act('PATCH', `agents/${carla}`, { muted: true });
  await act('PATCH', 'rules', { responders: 'all' });
  say('hola a todos');
  await ended(2);
  await settle();
  assert.equal(adapter.turns.length, 2);
  say('@Beto ¿y vos?');
  await ended(3);
  say('@Carla ¿y vos?');
  await until(() => events('notice').length > 0);
  await settle();
  assert.match(events('notice').at(-1)!.body!, /^Carla está en silencio/);
  const answers = events('message').filter(({ author }) => author !== 'human').map(({ authorName }) => authorName);
  assert.deepEqual(answers.slice(2), ['Beto']);
});

test('un externo se frena en pausa, en silencio y en el tope, y puede seguir leyendo', async (t) => {
  const { rooms, room, external, post, say, act, current, setRule, events } = await setUp(t);
  say('@Externo hola');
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
  say('@Externo seguí');
  post('cuarto');
});

test('cada motivo que frena a un externo llega con su código al publicar, al guardar en el documento y al proponer para la mesa', async (t) => {
  const { rooms, documents, room, external, post, say, act, setRule } = await setUp(t);
  const patch = { roomId: room.id, section: 'Idea', content: 'x', reason: 'prueba' };
  const refused = (motive: string) => {
    assert.throws(() => post('no sale'), { statusCode: 409, code: `post_${motive}` });
    assert.throws(() => documents.patchAsExternal(external, patch), { statusCode: 409, code: `save_${motive}` });
    const proposal = rooms.raiseRequestRefused(rooms.find(room.id), external);
    assert.deepEqual([proposal?.statusCode, proposal?.code], [409, `raise_request_${motive}`]);
  };

  refused('not_called');
  say('@Externo hola');
  assert.equal(rooms.raiseRequestRefused(rooms.find(room.id), external), null);
  await act('POST', 'pause');
  refused('paused');
  await act('POST', 'resume');
  await act('PATCH', `agents/${external}`, { muted: true });
  refused('muted');
  await act('PATCH', `agents/${external}`, { muted: false });
  await act('POST', 'stop');
  refused('stopped');
  say('@Externo seguí');
  setRule('maxAgentMessagesPerRound', 1);
  post('entra');
  refused('limit');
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
  say('@Ana y @Externo hola');
  await until(() => adapter.turns.length === 1);
  post('uno');
  assert.throws(() => post('dos'), {
    statusCode: 409,
    code: 'post_last_slot_taken',
    values: { name: 'Ana' },
    message: 'El último lugar de la ronda es de Ana, que está pensando: no se publicó.',
  });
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
  say('@Externo hola');
  assert.deepEqual((await wait).events.map((event) => event.type), ['pause', 'rules', 'message']);
});

test('la interfaz recibe la ronda actualizada con cada mensaje', async (t) => {
  const { app, host, post, say } = await setUp(t);
  say('@Externo hola');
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
  assert.equal(await act('PATCH', 'rules', { unlimited: 'sí' }), 400);
  assert.equal(await act('PATCH', 'agents/human', { muted: true }), 404);
  assert.equal(await act('PATCH', 'agents/otro', { muted: true }), 404);
  assert.equal(await act('PATCH', 'rules', { maxAgentMessagesPerRound: 10 }), 200);
  assert.equal(await act('PATCH', 'rules', { maxAgentMessagesPerRound: 10 }), 200);
  assert.deepEqual(current().rules, { responders: 'mentioned', maxAgentMessagesPerRound: 10, unlimited: false, metasalaLiftsLimit: false });
  assert.deepEqual(events('rules').map((event) => event.body), ['El máximo de mensajes de agentes antes de esperarte pasó de 6 a 10.']);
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

const rule = (rooms: Rooms, id: string, responders: 'mentioned' | 'all') => rooms.setRules(id, { responders });

test('sin mensajes de la persona, "todos" no habilita a un externo', async (t) => {
  const { rooms, room, post } = await setUp(t);
  rule(rooms, room.id, 'all');
  assert.throws(() => post('hola'), /Nadie te convocó/);
});

test('cambiar la regla no convoca ni revoca por mensajes anteriores', async (t) => {
  const { rooms, room, post, say } = await setUp(t);
  rule(rooms, room.id, 'mentioned');
  say('general');
  rule(rooms, room.id, 'all');
  assert.throws(() => post('me meto'), /Nadie te convocó/);
  say('ahora sí, todos');
  rule(rooms, room.id, 'mentioned');
  post('acá estoy');
});

test('una mención vale hasta el próximo mensaje de la persona, y wait no despierta por una vencida', async (t) => {
  const { rooms, room, external, agents, post, say } = await setUp(t);
  rule(rooms, room.id, 'mentioned');
  const other = agents.idByToken(agents.create('Otro').token)!;
  rooms.join(room.id, other);
  say('@Externo mirá');
  rooms.readUnread(room.id, external);
  post('empiezo');
  post('terminé');
  say('@Otro ¿y vos?');
  rooms.postMessage({ roomId: room.id, author: other, body: '@Externo fijate' });
  say('dejalo');
  const signal = new AbortController().signal;
  assert.deepEqual((await rooms.waitForUnread(room.id, external, 50, signal)).events, []);
  say('@Externo ahora');
  const { events } = await rooms.waitForUnread(room.id, external, 1000, signal);
  assert.equal(events.at(-1)!.body, '@Externo ahora');
});

test('quien estaba en silencio al ser convocado no queda habilitado al volver', async (t) => {
  const { rooms, room, external, post, say } = await setUp(t);
  rooms.setMuted(room.id, external, true);
  say('@Externo hola');
  rooms.setMuted(room.id, external, false);
  assert.throws(() => post('hola'), /Nadie te convocó/);
});

test('retiene una respuesta escrita sobre una historia vieja, sin perder nada', async (t) => {
  const { rooms, room, external, agents, current, say } = await setUp(t);
  const other = agents.idByToken(agents.create('Otro').token)!;
  rooms.join(room.id, other);
  say('@Externo y @Otro, ¿qué opinan?');
  rooms.readUnread(room.id, external);
  rooms.readUnread(room.id, other);
  const send = (author: string, body: string, clientId?: string) =>
    rooms.postAsExternal({ roomId: room.id, author, body, ...(clientId && { clientId }) });
  const isHeld = (result: ReturnType<typeof send>) => 'missed' in result;

  assert.equal(isHeld(send(other, 'que sí')), false);
  const before = rooms.cursor(room.id, external);
  const first = send(external, 'que sí', 'b');
  assert.ok('missed' in first);
  assert.deepEqual(first.missed.events.map(({ body }) => body), ['que sí']);
  assert.equal(rooms.cursor(room.id, external), before);
  assert.equal(current().roundMessages, 1);

  // El cliente reintenta solo: mismo aviso, sin publicar.
  assert.ok(isHeld(send(external, 'que sí', 'b')));

  const published = send(external, 'además, esto', 'b');
  assert.ok('event' in published);
  const retried = send(external, 'además, esto', 'b');
  assert.ok('event' in retried && !retried.created && retried.event.seq === published.event.seq);
});

test('después de leer, el mismo texto y client_id se publica', async (t) => {
  const { rooms, room, external, agents, say } = await setUp(t);
  const other = agents.idByToken(agents.create('Otro').token)!;
  rooms.join(room.id, other);
  say('@Externo y @Otro hola');
  rooms.readUnread(room.id, external);
  rooms.postMessage({ roomId: room.id, author: other, body: 'hola' });
  const message = { roomId: room.id, author: external, body: 'hola', clientId: 'x' };
  assert.ok('missed' in rooms.postAsExternal(message));
  rooms.readUnread(room.id, external);
  assert.ok('event' in rooms.postAsExternal(message));
});

test('un encargo de la persona admite un solo mensaje después de que ella escriba otra cosa', async (t) => {
  const { rooms, room, post, say } = await setUp(t);
  rooms.setRules(room.id, { responders: 'mentioned' });
  say('@Externo investigá esto');
  post('empiezo');
  say('mientras tanto, otra cosa');
  say('y otra más');
  post('terminé');
  assert.throws(() => post('algo más'), /Nadie te convocó/);
});

test('si les escribís a todos y después a uno solo, a los demás les queda un mensaje para terminar', async (t) => {
  const { rooms, room, agents, post, say } = await setUp(t);
  rooms.setRules(room.id, { responders: 'all' });
  rooms.join(room.id, agents.idByToken(agents.create('Otro').token)!);
  say('avancen');
  post('empiezo');
  say('@Otro ¿cómo vas?');
  post('terminé');
  assert.throws(() => post('algo más'), /Nadie te convocó/);
  say('sigan');
  post('sigo');
  post('listo');
});

test('wait despierta por un encargo que llegó mientras el agente estaba ocupado, si todavía puede contestarlo', async (t) => {
  const { rooms, room, external, agents, post, say } = await setUp(t);
  rooms.setRules(room.id, { responders: 'mentioned' });
  rooms.join(room.id, agents.idByToken(agents.create('Otro').token)!);
  rooms.readUnread(room.id, external);
  const wait = async () => {
    const { events } = await rooms.waitForUnread(room.id, external, 50, new AbortController().signal);
    return events.map(({ body }) => body);
  };

  say('@Externo investigá esto');
  say('@Otro revisá aquello');
  assert.deepEqual(await wait(), ['@Externo investigá esto', '@Otro revisá aquello']);
  assert.deepEqual(await wait(), []);
  post('terminé');

  say('@Externo algo más');
  say('otra cosa');
  post('hecho');
  assert.deepEqual(await wait(), []);
});

test('un encargo que quedó detrás de una ronda a ciegas despierta recién cuando termina', async (t) => {
  const { adapter, rooms, room, external, addAgent, post, say } = await setUp(t);
  rooms.setRules(room.id, { responders: 'mentioned' });
  addAgent('Ana');
  addAgent('Beto');
  rooms.readUnread(room.id, external);
  let finish = () => {};
  adapter.scripts.push(
    async (turn) => void (await turn.say('primera')),
    async (turn) => {
      await new Promise<void>((resolve) => (finish = resolve));
      await turn.say('segunda');
    },
  );
  const wait = (ms: number) => rooms.waitForUnread(room.id, external, ms, new AbortController().signal);

  say('@Externo investigá esto');
  rooms.postMessage({ roomId: room.id, author: 'human', body: '¿Qué opinan?', clientId: crypto.randomUUID(), blind: true });
  await until(() => adapter.turns.length === 2);
  assert.deepEqual((await wait(50)).events, []);
  const waiting = wait(3000);
  finish();
  assert.ok((await waiting).events.some(({ body }) => body === '@Externo investigá esto'));
  post('terminé');
});

test('silenciar, quitar o detener cancela el encargo, y una mención de otro agente no lo crea', async (t) => {
  const { rooms, room, external, agents, post, say, act } = await setUp(t);
  rooms.setRules(room.id, { responders: 'mentioned' });
  const pending = () => {
    say('@Externo investigá');
    say('otra cosa');
  };
  pending();
  rooms.setMuted(room.id, external, true);
  rooms.setMuted(room.id, external, false);
  assert.throws(() => post('tarde'), /Nadie te convocó/);

  pending();
  rooms.leave(room.id, external, 'human');
  rooms.join(room.id, external);
  assert.throws(() => post('tarde'), /Nadie te convocó/);

  pending();
  await act('POST', 'stop');
  say('sigamos');
  assert.throws(() => post('tarde'), /Nadie te convocó/);

  const other = agents.idByToken(agents.create('Otro').token)!;
  rooms.join(room.id, other);
  say('@Otro hola');
  rooms.postMessage({ roomId: room.id, author: other, body: '@Externo ¿y vos?' });
  say('otra cosa');
  assert.throws(() => post('tarde'), /Nadie te convocó/);
});

test('repetir el mismo texto sin leer no se publica, con cualquier client_id', async (t) => {
  const { rooms, room, external, agents, say } = await setUp(t);
  const other = agents.idByToken(agents.create('Otro').token)!;
  rooms.join(room.id, other);
  say('@Externo y @Otro, ¿qué opinan?');
  rooms.readUnread(room.id, external);
  rooms.postMessage({ roomId: room.id, author: other, body: 'yo primero' });
  const send = (clientId?: string) =>
    rooms.postAsExternal({ roomId: room.id, author: external, body: 'que sí', ...(clientId && { clientId }) });
  assert.ok('missed' in send());
  assert.ok('missed' in send());
  assert.ok('missed' in send('nuevo'));
  assert.ok('missed' in send('otro'));
  rooms.readUnread(room.id, external);
  assert.ok('event' in send());
});

test('wait entrega todas las páginas de lo que despertó al agente', async (t) => {
  const { rooms, room, external, agents, say } = await setUp(t);
  const other = agents.idByToken(agents.create('Otro').token)!;
  rooms.join(room.id, other);
  say('@Externo y @Otro, lean');
  const long = 'x'.repeat(15_000);
  for (const part of ['1', '2', '3']) rooms.postMessage({ roomId: room.id, author: other, body: part + long });
  const seen: string[] = [];
  for (;;) {
    const page = await rooms.waitForUnread(room.id, external, 50, new AbortController().signal);
    if (page.events.length === 0) break;
    seen.push(...page.events.filter(({ type }) => type === 'message').map(({ body }) => body![0]!));
  }
  assert.deepEqual(seen, ['@', '1', '2', '3']);
});

test('wait vuelve a esperar aunque lo último sea un evento que no se entrega', async (t) => {
  const { db, rooms, room, external, agents, say } = await setUp(t);
  const other = agents.idByToken(agents.create('Otro').token)!;
  rooms.join(room.id, other);
  say('@Externo y @Otro, lean');
  for (const part of ['1', '2', '3']) rooms.postMessage({ roomId: room.id, author: other, body: part.repeat(15_000) });
  db.prepare(`INSERT INTO events (room_id, type, author, created_at) VALUES (?, 'turn_end', 'system', '')`).run(room.id);
  const wait = () => rooms.waitForUnread(room.id, external, 100, new AbortController().signal);
  while ((await wait()).hasMore);
  const startedAt = performance.now();
  assert.deepEqual((await wait()).events, []);
  assert.ok(performance.now() - startedAt >= 80);
});

test('una convocatoria de una versión anterior sigue valiendo', async (t) => {
  const { db, room, external, post } = await setUp(t);
  db.prepare(`INSERT INTO events (room_id, type, author, body, meta, created_at) VALUES (?, 'message', 'human', '@Externo hola', ?, '')`)
    .run(room.id, JSON.stringify({ mentions: [external] }));
  assert.equal(post('acá estoy').body, 'acá estoy');
});

test('sin tope, los agentes siguen más allá del número y el turno lo sabe', async (t) => {
  const { adapter, addAgent, say, act, status, ended, replies, events } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  assert.equal(await act('PATCH', 'rules', { maxAgentMessagesPerRound: 1, unlimited: true }), 200);
  adapter.scripts.push(
    async (turn) => void (await turn.say('@Beto seguí')),
    async (turn) => void (await turn.say('@Ana te toca')),
  );
  say('@Ana empezá');
  await ended(3);
  await settle();
  assert.deepEqual(replies(), ['@Beto seguí', '@Ana te toca', 'listo']);
  assert.equal(status(), 'idle');
  assert.match(adapter.turns[2]!.request.prompt, /Mensajes de agentes en esta ronda: 2\. La sala no tiene tope/);
  assert.deepEqual(events('rules').map((event) => event.body), [
    'Sin tope: los agentes pueden seguir sin esperarte hasta que pauses, detengas o vuelvas a poner el tope. El máximo de mensajes de agentes antes de esperarte pasó de 6 a 1, para cuando vuelvas a poner el tope.',
  ]);
});

test('volver a poner el tope lo dice con el número que queda', async (t) => {
  const { act, events } = await setUp(t);
  await act('PATCH', 'rules', { unlimited: true });
  await act('PATCH', 'rules', { unlimited: false, maxAgentMessagesPerRound: 1 });
  assert.equal(events('rules').at(-1)!.body, 'Volvió el tope: la sala te espera después de 1 mensaje de agentes.');
});

test('volver a poner el tope con la ronda ya pasada avisa que el próximo espera', async (t) => {
  const { say, post, act, events, current } = await setUp(t);
  await act('PATCH', 'rules', { unlimited: true, maxAgentMessagesPerRound: 1 });
  say('@Externo hola');
  post('uno');
  post('dos');
  await act('PATCH', 'rules', { unlimited: false });
  assert.match(events('rules').at(-1)!.body!, /Esta ronda ya llegó a ese número: el próximo agente espera a que escribas\.$/);
  assert.throws(() => post('tres'), /tope/);
  assert.equal(current().status, 'limit');
});

async function reachLimitWithQueue(t: TestContext) {
  const started = await setUp(t);
  const { adapter, addAgent, say, act, current } = started;
  const ana = addAgent('Ana');
  const beto = addAgent('Beto');
  await act('PATCH', 'rules', { maxAgentMessagesPerRound: 1 });
  adapter.scripts.push(async (turn) => void (await turn.say('@Beto seguí')));
  say('@Ana empezá');
  await until(() => current().status === 'limit');
  await settle();
  assert.deepEqual(current().queue, [beto]);
  return { ...started, ana, beto };
}

for (const [change, rules] of [
  ['subir el número', { maxAgentMessagesPerRound: 2 }],
  ['quitar el tope', { unlimited: true }],
] as const) {
  test(`al llegar al tope la cola espera, y ${change} la retoma`, async (t) => {
    const { act, ended, replies, events, current } = await reachLimitWithQueue(t);
    assert.equal(current().status, 'limit');
    assert.equal(await act('PATCH', 'rules', rules), 200);
    await ended(2);
    await settle();
    assert.deepEqual(replies(), ['@Beto seguí', 'listo']);
    assert.match(events('rules').at(-1)!.body!, / La sala ya no espera que escribas\.$/);
    assert.equal(current().status, 'idle');
  });
}

test('si escribís con la sala en el tope, la cola vieja se descarta y convoca tu mensaje', async (t) => {
  const { ana, say, ended, events, current } = await reachLimitWithQueue(t);
  say('@Ana de nuevo vos');
  await ended(2);
  await settle();
  assert.deepEqual(events('turn_start').map((event) => event.turn?.agentId), [ana, ana]);
  assert.deepEqual(current().queue, []);
  assert.equal(current().status, 'idle');
});

test('si no se puede guardar el silencio, el agente no sale de la cola que espera en el tope', async (t) => {
  const { db, room, moderator, beto, current, act, ended } = await reachLimitWithQueue(t);
  db.exec(`CREATE TRIGGER sin_disco BEFORE INSERT ON events WHEN NEW.type = 'mute'
           BEGIN SELECT RAISE(ABORT, 'sin disco'); END`);
  assert.throws(() => moderator.setMuted(room.id, beto, true), /sin disco/);
  db.exec('DROP TRIGGER sin_disco');
  assert.deepEqual(current().queue, [beto]);
  await act('PATCH', 'rules', { unlimited: true });
  await ended(2);
});

test('silenciar a quien espera en el tope lo saca de la cola', async (t) => {
  const { room, moderator, beto, current, act, adapter } = await reachLimitWithQueue(t);
  moderator.setMuted(room.id, beto, true);
  assert.deepEqual(current().queue, []);
  await act('PATCH', 'rules', { unlimited: true });
  await settle();
  assert.equal(adapter.turns.length, 1);
});

test('si la ronda a ciegas se rechaza en el tope, la cola sigue esperando', async (t) => {
  const { rooms, room, beto, current } = await reachLimitWithQueue(t);
  const ask = () =>
    rooms.postMessage({ roomId: room.id, author: 'human', body: '¿Qué opinan?', clientId: crypto.randomUUID(), blind: true });
  assert.throws(ask, { statusCode: 409, code: 'blind_round_over_limit', values: { limit: 1, count: 2 } });
  assert.deepEqual(current().queue, [beto]);
  assert.equal(current().status, 'limit');
});

test('si levantás el tope en pausa, la cola sigue recién al reanudar', async (t) => {
  const { adapter, act, ended, events } = await reachLimitWithQueue(t);
  await act('POST', 'pause');
  await act('PATCH', 'rules', { unlimited: true });
  await settle();
  assert.equal(adapter.turns.length, 1);
  assert.match(events('rules').at(-1)!.body!, / Cuando reanudes, la sala sigue\.$/);
  await act('POST', 'resume');
  await ended(2);
});

test('si se levanta el tope mientras alguien piensa, el próximo espera a que termine', async (t) => {
  const { adapter, addAgent, say, post, act, current, ended, events } = await setUp(t);
  addAgent('Ana');
  const beto = addAgent('Beto');
  await act('PATCH', 'rules', { maxAgentMessagesPerRound: 2 });
  let finish = () => {};
  adapter.scripts.push(async (turn) => {
    await turn.say('@Beto seguí');
    await new Promise<void>((resolve) => (finish = resolve));
  });
  say('@Ana y @Externo hola');
  await until(() => current().roundMessages === 1);
  post('uno');
  assert.throws(() => post('dos'), /tope/);
  assert.equal(current().status, 'limit');
  await act('PATCH', 'rules', { unlimited: true });
  await settle();
  assert.equal(current().status, 'running');
  assert.equal(adapter.turns.length, 1);
  finish();
  await ended(2);
  assert.equal(events('turn_start').at(-1)!.turn!.agentId, beto);
});

test('un externo que espera frenado por el tope se entera una vez cuando lo quitás', async (t) => {
  const { rooms, room, external, post, say, act } = await setUp(t);
  await act('PATCH', 'rules', { maxAgentMessagesPerRound: 1 });
  say('@Externo hola');
  post('uno');
  assert.throws(() => post('dos'), /tope/);
  rooms.readUnread(room.id, external);
  const waiting = rooms.waitForUnread(room.id, external, 3000, new AbortController().signal);
  await act('PATCH', 'rules', { unlimited: true });
  assert.deepEqual((await waiting).events.map((event) => event.type), ['rules']);
  post('dos');
  assert.deepEqual((await rooms.waitForUnread(room.id, external, 100, new AbortController().signal)).events, []);
});

test('un externo que espera en silencio se entera cuando se lo quitás, si todavía puede contestar', async (t) => {
  const { rooms, room, external, agents, post, say, act } = await setUp(t);
  rooms.setRules(room.id, { responders: 'mentioned' });
  const other = agents.idByToken(agents.create('Otro').token)!;
  rooms.join(room.id, other);
  say('@Externo hola');
  await act('PATCH', `agents/${external}`, { muted: true });
  assert.throws(() => post('callado'), /en silencio/);
  for (const id of [external, other]) rooms.readUnread(room.id, id);
  const wait = (id: string, ms: number) => rooms.waitForUnread(room.id, id, ms, new AbortController().signal);
  const waiting = [wait(external, 3000), wait(other, 100)];
  await act('PATCH', `agents/${external}`, { muted: false });
  assert.deepEqual((await Promise.all(waiting)).map(({ events }) => events.length), [1, 0]);
  post('ahora sí');
});

test('una ronda a ciegas no despierta a un externo, y al terminar le avisa si todavía puede contestar', async (t) => {
  const { adapter, rooms, room, external, addAgent, post, say, act } = await setUp(t);
  rooms.setRules(room.id, { responders: 'mentioned' });
  addAgent('Ana');
  addAgent('Beto');
  const wait = (ms: number) => rooms.waitForUnread(room.id, external, ms, new AbortController().signal);
  const startBlindRound = async () => {
    const turns = adapter.turns.length;
    let finish = () => {};
    adapter.scripts.push(
      async (turn) => void (await turn.say('primera')),
      async (turn) => {
        await new Promise<void>((resolve) => (finish = resolve));
        await turn.say('segunda');
      },
    );
    rooms.postMessage({ roomId: room.id, author: 'human', body: '¿Qué opinan?', clientId: crypto.randomUUID(), blind: true });
    await until(() => adapter.turns.length === turns + 2);
    return () => finish();
  };

  say('@Externo investigá esto');
  rooms.readUnread(room.id, external);
  const finishFirst = await startBlindRound();
  assert.throws(() => post('terminé'), /ronda a ciegas/);
  assert.deepEqual((await wait(50)).events, []);
  const first = wait(3000);
  finishFirst();
  assert.match((await first).events.at(-1)!.body!, /^Fin de la ronda a ciegas/);
  post('terminé');

  say('@Externo otra cosa');
  rooms.readUnread(room.id, external);
  for (const muted of [true, false]) await act('PATCH', `agents/${external}`, { muted });
  say('@Externo un encargo más');
  const finishSecond = await startBlindRound();
  assert.deepEqual((await wait(50)).events, []);
  const second = wait(3000);
  finishSecond();
  assert.ok((await second).events.some(({ body }) => body === '@Externo un encargo más'));
  post('listo');
});

test('si levantás el tope en pausa, el externo se entera recién al reanudar', async (t) => {
  const { rooms, room, external, post, say, act } = await setUp(t);
  await act('PATCH', 'rules', { maxAgentMessagesPerRound: 1 });
  say('@Externo hola');
  post('uno');
  assert.throws(() => post('dos'), /tope/);
  await act('POST', 'pause');
  await act('PATCH', 'rules', { unlimited: true });
  rooms.readUnread(room.id, external);
  const wait = (ms: number) => rooms.waitForUnread(room.id, external, ms, new AbortController().signal);
  assert.deepEqual((await wait(100)).events, []);
  const waiting = wait(3000);
  await act('POST', 'resume');
  assert.deepEqual((await waiting).events.map((event) => event.type), ['resume']);
  post('dos');
});

test('volver a poner el tope en medio de una ronda a ciegas avisa que rige al terminarla', async (t) => {
  const { adapter, rooms, room, addAgent, act, events, ended } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  await act('PATCH', 'rules', { maxAgentMessagesPerRound: 1, unlimited: true });
  let finish = () => {};
  adapter.scripts.push(
    async (turn) => void (await turn.say('primera')),
    async (turn) => {
      await new Promise<void>((resolve) => (finish = resolve));
      await turn.say('segunda');
    },
  );
  rooms.postMessage({ roomId: room.id, author: 'human', body: '¿Qué opinan?', clientId: crypto.randomUUID(), blind: true });
  await until(() => adapter.turns.length === 2);
  await act('PATCH', 'rules', { unlimited: false });
  assert.match(events('rules').at(-1)!.body!, /Esta ronda ya llegó a ese número: cuando termine la ronda a ciegas, el próximo agente espera a que escribas\.$/);
  finish();
  await ended(2);
});

test('con la cola esperando en el tope, podés empezar una ronda a ciegas', async (t) => {
  const { adapter, rooms, room, addAgent, say, act, current, events } = await setUp(t);
  const ana = addAgent('Ana');
  addAgent('Beto');
  await act('PATCH', 'rules', { maxAgentMessagesPerRound: 2 });
  adapter.scripts.push(
    async (turn) => void (await turn.say('@Beto seguí')),
    async (turn) => void (await turn.say('@Ana te toca')),
  );
  say('@Ana empezá');
  await until(() => current().status === 'limit');
  await settle();
  assert.deepEqual(current().queue, [ana]);
  rooms.postMessage({ roomId: room.id, author: 'human', body: '¿Qué opinan?', clientId: crypto.randomUUID(), blind: true });
  await until(() => events('notice').some(({ body }) => body?.startsWith('Fin de la ronda a ciegas.') ?? false));
  assert.equal(events('turn_start').length, 4);
});

test('sin tope, la ronda a ciegas no exige que el número alcance para todos', async (t) => {
  const { rooms, room, addAgent, act, events } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  await act('PATCH', 'rules', { maxAgentMessagesPerRound: 1 });
  const ask = () =>
    rooms.postMessage({ roomId: room.id, author: 'human', body: '¿Qué opinan?', clientId: crypto.randomUUID(), blind: true });
  assert.throws(ask, { statusCode: 409, code: 'blind_round_over_limit', values: { limit: 1, count: 2 } });
  await act('PATCH', 'rules', { unlimited: true });
  ask();
  await until(() => events('notice').some(({ body }) => body?.startsWith('Fin de la ronda a ciegas.') ?? false));
});

test('un externo frenado por el tope publica cuando lo quitás', async (t) => {
  const { post, say, act, current } = await setUp(t);
  await act('PATCH', 'rules', { maxAgentMessagesPerRound: 1 });
  say('@Externo hola');
  post('uno');
  assert.throws(() => post('dos'), /tope/);
  assert.equal(current().status, 'limit');
  await act('PATCH', 'rules', { unlimited: true });
  assert.equal(current().status, 'idle');
  post('dos');
  post('tres');
});

test('el cambio de reglas dice si vino desde la ventana de la app', async (t) => {
  const { app, host, origin, room, events } = await setUp(t, 'clave-de-prueba');
  const patch = async (payload: Json, key?: string) => {
    const headers = { host, origin, ...(key && { 'x-salas-ventana': key }) };
    return (await app.inject({ method: 'PATCH', url: `/api/rooms/${room.id}/rules`, headers, payload })).statusCode;
  };
  assert.equal(await patch({ maxAgentMessagesPerRound: 5 }, 'clave-de-prueba'), 200);
  assert.equal(await patch({ maxAgentMessagesPerRound: 4 }), 200);
  assert.equal(await patch({ maxAgentMessagesPerRound: 3 }, 'otra-clave'), 200);
  assert.deepEqual(events('rules').map(({ via }) => via), ['window', 'other', 'other']);
});

test('sin ventana, el cambio de reglas queda sin canal conocido', async (t) => {
  const { act, events } = await setUp(t);
  await act('PATCH', 'rules', { unlimited: true });
  assert.deepEqual(events('rules').map(({ via }) => via), ['unknown']);
});
