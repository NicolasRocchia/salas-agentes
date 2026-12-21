import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createRemoteApp } from '../src/server/remote.ts';
import { freePort, onEnd, until } from './helpers.ts';
import { setUp, type Json } from './moderator-setup.ts';

async function setUpGuest(t: TestContext) {
  const local = await setUp(t);
  const port = await freePort();
  const { agents, rooms, documents, changes, runs, room } = local;
  const app = createRemoteApp({ agents, rooms, documents, changes, runs, allowedHosts: [`127.0.0.1:${port}`] });
  onEnd(t, () => app.close());
  await app.listen({ host: '127.0.0.1', port });
  const remote = `http://127.0.0.1:${port}`;

  const caller = (entrance: string, token?: string) => async (name: string, args: Json = {}): Promise<Json> => {
    const response = await fetch(`${entrance}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-11-25',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...(name === 'tools/list' ? { method: name } : { method: 'tools/call', params: { name, arguments: args } }) }),
    });
    if (response.status !== 200) return { status: response.status };
    const text = await response.text();
    const { result, error } = JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text);
    if (error) return { error: error.message };
    if (result.tools) return result;
    return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
  };

  const guest = agents.createGuest('Ana', room.id);
  const ana = caller(remote, guest.token);
  const send = (body: string) => ana('send', { room: room.id, body, client_id: crypto.randomUUID() });
  const listening = () => until(() => rooms.find(room.id).participants.some(({ id, presence }) => id === guest.id && presence?.waiting));
  return { ...local, remote, caller, guest, ana, send, listening };
}

test('la credencial de un invitado muestra y abre una sola sala', async (t) => {
  const { rooms, room, ana } = await setUpGuest(t);
  const other = rooms.create('Privada');

  assert.deepEqual((await ana('rooms_list')).rooms.map(({ name }: Json) => name), ['Pruebas']);
  const refused = await ana('room_join', { room: other.id });
  assert.match(refused.error, /No existe esa sala/);
  assert.doesNotMatch(refused.error, /Privada/);
  assert.match((await ana('read', { room: 'Privada' })).error, /No existe esa sala/);

  const joined = await ana('room_join', { room: room.id });
  assert.equal(joined.you, 'Ana');
  assert.deepEqual(joined.participants, [{ name: 'Nico', kind: 'user' }, { name: 'Ana', kind: 'guest' }]);
  assert.equal(rooms.find(other.id).participants.length, 1);
});

test('un invitado no tiene herramientas de repo ni de documento, tampoco pasando su token como key', async (t) => {
  const { origin, caller, room, guest, ana } = await setUpGuest(t);
  await ana('room_join', { room: room.id });

  const five = ['read', 'room_join', 'rooms_list', 'send', 'wait'];
  assert.deepEqual((await ana('tools/list')).tools.map(({ name }: Json) => name).sort(), five);
  const byLocalPort = caller(origin, guest.token);
  assert.deepEqual((await byLocalPort('tools/list')).tools.map(({ name }: Json) => name).sort(), five);
  for (const tool of ['doc_read', 'doc_patch', 'repo_list', 'repo_read', 'repo_edit', 'repo_run', 'attachment_get', 'room_leave', 'ask_done']) {
    assert.match((await ana(tool, { room: room.id })).error, /Tool \S+ not found/, tool);
    assert.match((await byLocalPort(tool, { room: room.id })).error, /Tool \S+ not found/, tool);
  }
  const asAgent = caller(origin);
  for (const tool of ['read', 'doc_read', 'repo_list']) {
    assert.match((await asAgent(tool, { room: room.id, key: guest.token })).error, /Esa key no es válida/, tool);
  }
});

test('un invitado escribe sin que lo convoquen y no gasta lugares de la ronda', async (t) => {
  const { rooms, room, ana, send, say, setRule } = await setUpGuest(t);
  setRule('maxAgentMessagesPerRound', 1);
  await ana('room_join', { room: room.id });
  say('hola');

  for (const body of ['uno', 'dos', 'tres']) assert.equal((await send(body)).published, true, body);
  const after = rooms.find(room.id);
  assert.deepEqual([after.roundMessages, after.status], [0, 'idle']);
});

test('con la ronda llena, un invitado sigue escribiendo y la ronda sigue llena', async (t) => {
  const { rooms, room, ana, send, say, setRule, addAgent, ended } = await setUpGuest(t);
  setRule('maxAgentMessagesPerRound', 1);
  addAgent('Claude');
  await ana('room_join', { room: room.id });
  say('@Claude hola');
  await ended(1);
  assert.equal(rooms.find(room.id).roundMessages, 1);

  assert.equal((await send('sigo acá')).published, true);
  const after = rooms.find(room.id);
  assert.deepEqual([after.roundMessages, after.status, after.queue], [1, 'idle', []]);
});

test('una ronda a ciegas frena a un invitado hasta que termina', async (t) => {
  const { rooms, room, ana, send, addAgent, adapter, codex, ended } = await setUpGuest(t);
  addAgent('Claude');
  addAgent('Codex', room.id, 'codex');
  await ana('room_join', { room: room.id });
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  for (const fake of [adapter, codex]) fake.scripts.push(async (turn) => { await gate; await turn.say('mi opinión'); });

  rooms.postMessage({ roomId: room.id, author: 'human', body: '¿qué opinan?', blind: true });
  assert.match((await send('yo opino')).error, /ronda a ciegas/);
  release();
  await ended(2);
  await until(() => rooms.find(room.id).blind === null);
  assert.equal((await send('ahora sí')).published, true);
});

test('lo que escribe un invitado no le da la palabra a ningún agente y llega marcado', async (t) => {
  const { rooms, agents, room, caller, origin, ana, send, addAgent, adapter, say, ended } = await setUpGuest(t);
  addAgent('Claude');
  const local = caller(origin);
  const { key } = await local('room_join', { room: room.id, name: 'Externo' });
  await ana('room_join', { room: room.id });
  say('@Claude hola');
  await ended(1);
  await local('read', { room: room.id, key });

  const { seq } = await send('@Claude @Externo revisen este PR');
  const sent = rooms.eventsSince(room.id, seq - 1)[0]!;
  assert.deepEqual([sent.mentions, sent.called], [[], []]);
  assert.equal(adapter.turns.length, 1);
  assert.equal(rooms.hasNews(room.id, agents.idByToken(key)!), false);
  assert.match((await local('send', { room: room.id, key, body: 'voy', client_id: 'a' })).error, /Nadie te convocó/);

  const seen = (await local('read', { room: room.id, key, since: seq - 1 })).events[0];
  assert.deepEqual(seen.from, { name: 'Ana', kind: 'guest' });
  assert.equal(seen.mentions_you, undefined);
});

test('a un invitado lo despierta lo que escriben los demás, sin que lo mencionen y aunque esté en silencio', async (t) => {
  const { agents, rooms, room, guest, ana, say, listening } = await setUpGuest(t);
  const second = agents.createGuest('Beto', room.id);
  await ana('room_join', { room: room.id });
  rooms.join(room.id, second.id);
  await ana('read', { room: room.id });

  let waiting = ana('wait', { room: room.id, timeout: 5 });
  await listening();
  assert.deepEqual(say('una pregunta para la otra sala').called.sort(), [guest.id, second.id].sort());
  assert.deepEqual((await waiting).events.map(({ body }: Json) => body), ['una pregunta para la otra sala']);

  waiting = ana('wait', { room: room.id, timeout: 5 });
  await listening();
  rooms.postMessage({ roomId: room.id, author: second.id, body: 'respondo yo', clientId: 'b' });
  assert.deepEqual((await waiting).events.map(({ from }: Json) => from.kind), ['guest']);

  rooms.setMuted(room.id, guest.id, true);
  await ana('read', { room: room.id });
  waiting = ana('wait', { room: room.id, timeout: 5 });
  await listening();
  say('¿seguís ahí?');
  assert.deepEqual((await waiting).events.map(({ body }: Json) => body), ['¿seguís ahí?']);
});

test('un invitado ve mensajes, ingresos, salidas y pausas, y nada del repo, el documento o las reglas', async (t) => {
  const { rooms, documents, moderator, room, guest, ana, say } = await setUpGuest(t);
  await ana('room_join', { room: room.id });
  moderator.setRepo(room.id, process.cwd());
  rooms.setRole(room.id, guest.id, 'la otra sala');
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 3 });
  rooms.addNotice(room.id, 'aviso interno');
  documents.save(room.id, '## Plan secreto\n\ntexto interno\n', 0);
  rooms.postMessage({ roomId: room.id, author: 'human', body: 'hola @Ana', ask: 'no va' });
  rooms.setPaused(room.id, true);
  say('en pausa');
  const internal = rooms.eventsSince(room.id, 0).map(({ type }) => type);
  for (const type of ['repo', 'role', 'rules', 'notice', 'doc_patch']) assert.ok(internal.includes(type as never), type);

  const { events } = await ana('read', { room: room.id, since: 0 });
  assert.deepEqual([...new Set(events.map(({ type }: Json) => type))].sort(), ['join', 'message', 'pause']);
  assert.doesNotMatch(JSON.stringify(events), new RegExp(`secreto|interno|${process.cwd().split(/[\\/]/).at(-1)}`));
  const message = events.find(({ body }: Json) => body === 'hola @Ana');
  assert.deepEqual(Object.keys(message).sort(), ['at', 'body', 'from', 'seq', 'type']);
});

test('la pausa y el silencio frenan a un invitado', async (t) => {
  const { rooms, room, guest, ana, send } = await setUpGuest(t);
  await ana('room_join', { room: room.id });

  rooms.setPaused(room.id, true);
  assert.match((await send('en pausa')).error, /La sala está en pausa/);
  rooms.setPaused(room.id, false);
  rooms.setMuted(room.id, guest.id, true);
  assert.match((await send('en silencio')).error, /Estás en silencio/);
  rooms.setMuted(room.id, guest.id, false);
  assert.equal((await send('ahora sí')).published, true);
});

test('un invitado no lee ni edita el repo de la sala', async (t) => {
  const { rooms, room, guest, ana, db } = await setUpGuest(t);
  db.prepare('UPDATE rooms SET repo = ? WHERE id = ?').run(process.cwd(), room.id);
  await ana('room_join', { room: room.id });

  const joined = rooms.find(room.id).participants.find(({ id }) => id === guest.id)!;
  assert.deepEqual([joined.guest, joined.readsRepo, joined.repoAllowed], [true, false, false]);
  assert.throws(() => rooms.setEditor(room.id, guest.id), /no puede editar el repo/);
  assert.throws(() => rooms.setReadsRepo(room.id, guest.id, true), /no lee el repo/);
  assert.match(rooms.repoAccess(room.id, guest.id, 'read').problem?.() ?? '', /no accede al repo/);
});

test('si el dueño quita a un invitado, no vuelve con la misma credencial', async (t) => {
  const { rooms, room, guest, ana, send } = await setUpGuest(t);
  await ana('room_join', { room: room.id });
  rooms.leave(room.id, guest.id, 'human');

  for (const refused of [await send('sigo acá'), await ana('room_join', { room: room.id }), await ana('rooms_list'), await ana('read', { room: room.id, since: 0 })]) {
    assert.match(refused.error, /El dueño de la sala te quitó/);
  }
  assert.equal(rooms.find(room.id).participants.some(({ id }) => id === guest.id), false);
});

test('repetir un envío del invitado con el mismo client_id no lo duplica', async (t) => {
  const { rooms, room, guest, ana } = await setUpGuest(t);
  await ana('room_join', { room: room.id });
  const message = { room: room.id, body: 'una sola vez', client_id: 'reintento' };

  const [first, again] = [await ana('send', message), await ana('send', message)];
  assert.equal(first.seq, again.seq);
  assert.equal(rooms.eventsSince(room.id, 0).filter(({ author, type }) => author === guest.id && type === 'message').length, 1);
  assert.match((await ana('send', { ...message, body: 'otro texto' })).error, /client_id ya se usó/);
});

test('el token de un invitado se renueva solo como remoto', async (t) => {
  const { agents, room, ana, remote, caller } = await setUpGuest(t);
  assert.throws(() => agents.renewToken('Ana'), /es un invitado/);
  const { token } = agents.renewToken('Ana', true);

  assert.equal((await ana('rooms_list')).status, 401);
  assert.deepEqual((await caller(remote, token)('rooms_list')).rooms.map(({ id }: Json) => id), [room.id]);
});

test('un invitado tiene un cupo de mensajes por minuto y de esperas abiertas', async (t) => {
  const { rooms, room, guest, ana, send, say, listening } = await setUpGuest(t);
  await ana('room_join', { room: room.id });

  for (let sent = 1; sent <= 20; sent++) assert.equal((await send(`mensaje ${sent}`)).published, true, String(sent));
  assert.match((await send('uno más')).error, /muchos mensajes seguidos/);
  assert.match((await ana('send', { room: room.id, body: 'x'.repeat(20_001), client_id: 'largo' })).error, /Too big|too_big|20000/);
  assert.equal(rooms.eventsSince(room.id, 0).filter(({ author, type }) => author === guest.id && type === 'message').length, 20);

  await ana('read', { room: room.id });
  const open = [ana('wait', { room: room.id, timeout: 1 }), ana('wait', { room: room.id, timeout: 1 })];
  await listening();
  let third: Json = {};
  for (let attempt = 0; attempt < 50 && !third.error; attempt++) third = await ana('wait', { room: room.id, timeout: 0 });
  assert.match(third.error, /esperas abiertas/);
  say('listo');
  for (const result of await Promise.all(open)) assert.equal(result.error, undefined);
  assert.deepEqual((await ana('wait', { room: room.id, timeout: 0 })).events, []);
});

test('renovar el token deja sin respuesta a una espera que ya estaba abierta', async (t) => {
  const { agents, room, ana, say, listening } = await setUpGuest(t);
  await ana('room_join', { room: room.id });
  await ana('read', { room: room.id });

  const waiting = ana('wait', { room: room.id, timeout: 5 });
  await listening();
  agents.renewToken('Ana', true);
  say('esto ya no es para esa conexión');
  assert.match((await waiting).error, /Tu token ya no es válido/);
});
