import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { InvitationTicket } from '../src/shared/invitations.ts';
import { createApp } from '../src/server/app.ts';
import { refusal, RequestError } from '../src/server/errors.ts';
import { Invitations } from '../src/server/invitations.ts';
import { Moderator } from '../src/server/moderator.ts';
import type { OpenChat } from '../src/server/open-chat.ts';
import { createRemoteApp } from '../src/server/remote.ts';
import { failure } from '../src/server/tool-result.ts';
import { freePort, onEnd, openRooms, tempDir, until } from './helpers.ts';

type Json = Record<string, any>;

function refused(work: () => unknown) {
  try {
    work();
  } catch (error) {
    assert.ok(error instanceof RequestError);
    return [error.statusCode, error.code, error.message];
  }
  throw new Error('No rechazó.');
}

async function setUp(t: TestContext) {
  let now = Date.now();
  const invitations = new Invitations(() => now);
  const resources = openRooms(tempDir(t));
  const { db, agents, rooms, documents, changes, runs } = resources;
  const port = await freePort();
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;
  const moderator = new Moderator({ rooms, documents, changes, runs, adapters: [], mcpUrl: `${origin}/mcp` });
  const openings: Parameters<OpenChat>[] = [];
  let prepareOpening: (() => Promise<void>) | null = null;
  const app = await createApp({ ...resources, moderator, invitations, allowedHosts: [host], openChat: async (...args) => {
    await prepareOpening?.();
    args[4]?.();
    openings.push([args[0], args[1], args[2], args[3]]);
    return { requested: true };
  } });
  onEnd(t, async () => { await app.close(); db.close(); });
  await app.listen({ host: '127.0.0.1', port });
  const room = rooms.create('Pruebas');
  const api = (method: 'GET' | 'POST', path: string, payload?: object, headers: Record<string, string> = { host, origin }) =>
    app.inject({ method, url: `/api/rooms/${room.id}/${path}`, headers, ...(payload && { payload }) });
  const invite = async () => {
    const clientId = randomUUID();
    const response = await api('POST', 'invitations', { clientId });
    assert.equal(response.statusCode, 200);
    return { ...response.json<InvitationTicket>(), clientId };
  };
  const status = async (clientId: string) => (await api('GET', `invitations/${clientId}`)).json() as Json;
  const call = async (args: Json, target = `${origin}/mcp`, token?: string): Promise<Json> => {
    const response = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25',
        ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'room_join', arguments: { room: room.id, ...args } } }),
    });
    if (response.status !== 200) return { status: response.status };
    const text = await response.text();
    const { content, isError } = JSON.parse(text.startsWith('{') ? text : /^data: (\{.*)$/m.exec(text)![1]!).result;
    return isError ? { error: content[0].text } : JSON.parse(content[0].text);
  };
  const count = () => db.prepare('SELECT COUNT(*) AS total FROM agents').get()!.total;
  return { ...resources, app, room, invite, status, api, call, count, invitations, openings, host, origin,
    advance: (ms: number) => { now += ms; }, prepareOpening: (work: (() => Promise<void>) | null) => { prepareOpening = work; } };
}

test('una invitación pendiente sigue identificando la sala después de renombrarla', async (t) => {
  const { app, room, invite, status, call, host, origin } = await setUp(t);
  const invitation = await invite();
  const renamed = await app.inject({
    method: 'PUT', url: `/api/rooms/${room.id}/name`, headers: { host, origin },
    payload: { name: 'Sala renombrada' },
  });
  assert.equal(renamed.statusCode, 200);
  assert.equal((await status(invitation.clientId)).state, 'pending');
  const joined = await call({ name: 'Lector', invitation: invitation.code });
  assert.equal(joined.room.id, room.id);
  assert.equal(joined.room.name, 'Sala renombrada');
  assert.equal((await status(invitation.clientId)).state, 'joined');
});

test('dos invitaciones se vinculan por separado; un ingreso sin código no confirma ninguna', async (t) => {
  const { invite, call, status, agents, room, rooms } = await setUp(t);
  const a = await invite();
  const b = await invite();
  await call({ name: 'Ajeno' });
  assert.equal((await status(a.clientId)).state, 'pending');
  assert.equal((await status(b.clientId)).state, 'pending');
  const ana = await call({ name: 'Ana', invitation: a.code });
  assert.ok(ana.key);
  assert.equal((await status(a.clientId)).agent.id, agents.idByToken(ana.key));
  assert.equal((await status(a.clientId)).agent.waiting, false);
  assert.equal((await status(b.clientId)).state, 'pending');
  const beto = await call({ name: 'Beto', invitation: b.code });
  assert.equal((await status(b.clientId)).agent.id, agents.idByToken(beto.key));
  const text = JSON.stringify([await status(a.clientId), await status(b.clientId), rooms.eventsSince(room.id, 0)]);
  for (const secret of [a.code, b.code, ana.key, beto.key]) assert.ok(!text.includes(secret));
});

test('repetir confirma la identidad sin recrearla ni reingresarla si salió', async (t) => {
  const { invite, call, status, rooms, room, agents, count } = await setUp(t);
  const invitation = await invite();
  const ana = await call({ name: 'Ana', invitation: invitation.code });
  const agentId = agents.idByToken(ana.key)!;
  const before = count();
  const joins = () => rooms.eventsSince(room.id, 0).filter(({ type }) => type === 'join').length;
  const joinedBefore = joins();
  const repeated = await call({ key: ana.key, invitation: invitation.code });
  assert.equal(repeated.present, true);
  assert.equal(repeated.key, undefined);
  assert.equal(joins(), joinedBefore);
  assert.match((await call({ name: 'Otra', invitation: invitation.code })).error, /ya se usó/);
  assert.equal(count(), before);
  rooms.leave(room.id, agentId, 'human');
  const outside = await call({ key: ana.key, invitation: invitation.code });
  assert.equal(outside.present, false);
  assert.match(outside.next, /No volviste a entrar/);
  assert.equal(joins(), joinedBefore);
  const confirmed = await status(invitation.clientId);
  assert.equal(confirmed.state, 'joined');
  assert.equal(confirmed.agent.present, false);
  assert.equal(confirmed.agent.waiting, false);
});

test('errores de código, sala, key y nombre no dejan identidad ni gastan el intento', async (t) => {
  const { invite, call, status, rooms, count, advance, api } = await setUp(t);
  const invitation = await invite();
  const other = rooms.create('Otra');
  await call({ name: 'Ocupado' });
  const before = count();
  for (const args of [
    { name: 'Nuevo', invitation: randomUUID() },
    { room: other.id, name: 'Nuevo', invitation: invitation.code },
    { key: 'incorrecta', invitation: invitation.code },
    { name: 'Ocupado', invitation: invitation.code },
  ]) assert.ok((await call(args)).error);
  assert.equal(count(), before);
  assert.equal((await status(invitation.clientId)).state, 'pending');
  const original = (await api('POST', 'invitations', { clientId: invitation.clientId })).json();
  assert.deepEqual(original, { code: invitation.code, expiresAt: invitation.expiresAt });
  advance(10 * 60_000);
  assert.equal((await status(invitation.clientId)).state, 'expired');
  assert.match((await call({ name: 'Nuevo', invitation: invitation.code })).error, /venció/);
  assert.equal(count(), before);
  assert.equal((await api('POST', 'invitations', { clientId: invitation.clientId })).statusCode, 410);
});

test('una invitación nueva puede confirmar a quien ya estaba, sin otro ingreso ni cambiar permisos', async (t) => {
  const { invite, call, status, rooms, room, agents, db } = await setUp(t);
  const ana = await call({ name: 'Ana' });
  const id = agents.idByToken(ana.key)!;
  db.prepare('UPDATE room_agents SET reads_repo = 0 WHERE room_id = ? AND agent_id = ?').run(room.id, id);
  const before = rooms.eventsSince(room.id, 0).length;
  const invitation = await invite();
  const confirmed = await call({ key: ana.key, invitation: invitation.code });
  assert.equal(confirmed.present, true);
  assert.equal(confirmed.key, undefined);
  assert.equal((await status(invitation.clientId)).agent.id, id);
  assert.equal(rooms.eventsSince(room.id, 0).length, before);
  assert.equal(rooms.find(room.id).participants.find((agent) => agent.id === id)!.readsRepo, false);
});

test('sala llena no consume la invitación; al liberar un lugar el mismo intento entra', async (t) => {
  const { invite, call, status, count, agents, rooms, room } = await setUp(t);
  const first = await call({ name: 'A0' });
  for (let i = 1; i < 10; i++) assert.ok((await call({ name: `A${i}` })).key);
  const invitation = await invite();
  const before = count();
  assert.match((await call({ name: 'Nuevo', invitation: invitation.code })).error, /ya tiene 10/);
  assert.equal(count(), before);
  assert.equal((await status(invitation.clientId)).state, 'pending');
  rooms.leave(room.id, agents.idByToken(first.key)!, 'human');
  assert.ok((await call({ name: 'Nuevo', invitation: invitation.code })).key);
});

test('dos consumos concurrentes vinculan una sola identidad', async (t) => {
  const { invite, call, status, count, agents } = await setUp(t);
  const invitation = await invite();
  const before = count() as number;
  const results = await Promise.all(['Ana', 'Beto'].map((name) => call({ name, invitation: invitation.code })));
  assert.equal(results.filter(({ key }) => key).length, 1);
  assert.equal(results.filter(({ error }) => error).length, 1);
  assert.equal(count(), before + 1);
  assert.equal((await status(invitation.clientId)).agent.id, agents.idByToken(results.find(({ key }) => key)!.key));
});

test('capacidad acotada sin desalojar intentos vigentes ni renovar su vida al consultarlos', () => {
  let now = 1000;
  const invitations = new Invitations(() => now);
  const first = invitations.create('sala', '0');
  for (let i = 1; i < 256; i++) invitations.create('sala', String(i));
  assert.throws(() => invitations.create('sala', 'otro'), /demasiadas/);
  now += 9 * 60_000;
  assert.equal(invitations.status('sala', '0').state, 'pending');
  assert.deepEqual(invitations.create('sala', '0'), first);
  assert.throws(() => invitations.create('otra', '0'), /otra sala/);
  now += 60_000;
  assert.equal(invitations.status('sala', '0').state, 'expired');
  const fresh = invitations.create('sala', 'nuevo');
  assert.notEqual(fresh.code, first.code);
  assert.throws(() => invitations.join('sala', first.code, null, () => { throw new Error('No debe entrar'); }), /no existe/);
  assert.throws(() => new Invitations().status('sala', 'nuevo'), /no está disponible/);
});

test('cada rechazo de una invitación lleva su estado, su código y su frase en español, y los chequeos van en orden', () => {
  let now = 1000;
  const invitations = new Invitations(() => now);
  const ticket = invitations.create('sala', 'intento');
  const other = invitations.create('sala', 'otro');
  const stay = () => { throw new Error('No debe entrar'); };
  const otherRoom = [409, 'invitation_other_room', 'Ese intento corresponde a otra sala.'];
  const unavailable = [404, 'invitation_unavailable', 'La invitación ya no está disponible. Creá otra.'];
  const needsCode = [409, 'invitation_needs_code', 'Este intento tiene una invitación. Incluí su código al abrir la ventana.'];
  const otherAttempt = [409, 'invitation_other_attempt', 'La invitación corresponde a otro intento.'];
  const missing = [404, 'invitation_missing', 'La invitación no existe para esta sala o ya no está disponible. Pedí otra.'];
  const used = [409, 'invitation_used', 'La invitación ya se usó. No se recupera la key: quitá al agente sin conexión e invitá de nuevo.'];
  const expired = [410, 'invitation_expired', 'La invitación venció. Creá otra con un intento nuevo.'];

  assert.deepEqual(refused(() => invitations.create('otra', 'intento')), otherRoom);
  assert.deepEqual(refused(() => invitations.status('otra', 'intento')), unavailable);
  assert.deepEqual(refused(() => invitations.status('sala', 'nadie')), unavailable);
  assert.deepEqual(refused(() => invitations.requireOpening('sala', 'intento')), needsCode);
  assert.equal(invitations.requireOpening('sala', 'nadie'), undefined);
  assert.deepEqual(refused(() => invitations.requireOpening('sala', 'intento', other.code)), otherAttempt);
  assert.deepEqual(refused(() => invitations.requireOpening('sala', 'intento', 'no-existe')), missing);
  assert.deepEqual(refused(() => invitations.requireOpening('otra', 'intento', ticket.code)), missing);
  assert.deepEqual(refused(() => invitations.join('otra', ticket.code, null, stay)), missing);
  assert.equal(invitations.requireOpening('sala', 'intento', ticket.code), undefined);

  invitations.join('sala', ticket.code, null, () => ({ agentId: 'ana' }));
  assert.deepEqual(refused(() => invitations.requireOpening('sala', 'intento', ticket.code)), [409, 'invitation_used_opening', 'La invitación ya se usó. Consultá el estado antes de abrir otra ventana.']);
  assert.deepEqual(refused(() => invitations.requireOpening('sala', 'otro', ticket.code)), otherAttempt);
  assert.deepEqual(refused(() => invitations.join('sala', ticket.code, null, stay)), used);
  assert.deepEqual(refused(() => invitations.join('sala', ticket.code, 'beto', stay)), used);
  assert.deepEqual(invitations.join('sala', ticket.code, 'ana', stay), { agentId: 'ana', result: null });

  now += 10 * 60_000;
  assert.deepEqual(refused(() => invitations.requireOpening('sala', 'intento', ticket.code)), expired);
  assert.deepEqual(refused(() => invitations.requireOpening('sala', 'intento', other.code)), expired);
  assert.deepEqual(refused(() => invitations.join('sala', ticket.code, 'beto', stay)), expired);
  assert.deepEqual(refused(() => invitations.join('sala', other.code, null, stay)), expired);
  assert.deepEqual(refused(() => invitations.join('otra', other.code, null, stay)), missing);
  assert.deepEqual(refused(() => invitations.create('otra', 'intento')), otherRoom);
  assert.deepEqual(refused(() => invitations.create('sala', 'intento')), expired);
  assert.deepEqual(refused(() => invitations.requireOpening('sala', 'intento')), needsCode);

  const full = new Invitations(() => now);
  const first = full.create('sala', '0');
  for (let made = 1; made < 256; made++) full.create('sala', String(made));
  assert.deepEqual(refused(() => full.create('sala', 'uno-más')), [429, 'invitations_full', 'Hay demasiadas invitaciones recientes. Esperá un momento.']);
  assert.deepEqual(refused(() => full.create('otra', '0')), otherRoom);
  assert.deepEqual(full.create('sala', '0'), first);
});

test('por HTTP un rechazo llega con su código; por MCP, solo con su frase', async (t) => {
  const { app, api, invite, call, rooms, room, invitations, advance, host, origin } = await setUp(t);
  const answered = async (response: ReturnType<typeof api>) => {
    const { statusCode, body } = await response;
    return [statusCode, JSON.parse(body)];
  };
  const other = rooms.create('Otra');
  const elsewhere = (method: 'GET' | 'POST', path: string, payload?: object) =>
    app.inject({ method, url: `/api/rooms/${other.id}/${path}`, headers: { host, origin }, ...(payload && { payload }) });
  const open = (payload: object) => answered(api('POST', 'chats', { adapter: 'codex', launchId: randomUUID(), ...payload }));
  const a = await invite();
  const b = await invite();
  const missing = 'La invitación no existe para esta sala o ya no está disponible. Pedí otra.';
  const used = 'La invitación ya se usó. No se recupera la key: quitá al agente sin conexión e invitá de nuevo.';
  const expired = 'La invitación venció. Creá otra con un intento nuevo.';

  assert.deepEqual(await answered(elsewhere('POST', 'invitations', { clientId: a.clientId })), [409, { message: 'Ese intento corresponde a otra sala.', code: 'invitation_other_room' }]);
  assert.deepEqual(await answered(elsewhere('GET', `invitations/${a.clientId}`)), [404, { message: 'La invitación ya no está disponible. Creá otra.', code: 'invitation_unavailable' }]);
  assert.deepEqual(await open({ clientId: a.clientId }), [409, { message: 'Este intento tiene una invitación. Incluí su código al abrir la ventana.', code: 'invitation_needs_code' }]);
  assert.deepEqual(await open({ clientId: a.clientId, invitation: b.code }), [409, { message: 'La invitación corresponde a otro intento.', code: 'invitation_other_attempt' }]);
  assert.deepEqual(await open({ clientId: a.clientId, invitation: randomUUID() }), [404, { message: missing, code: 'invitation_missing' }]);

  assert.deepEqual(await call({ name: 'Nadie', invitation: randomUUID() }), { error: missing });
  assert.ok((await call({ name: 'Ana', invitation: a.code })).key);
  assert.deepEqual(await call({ name: 'Beto', invitation: a.code }), { error: used });
  assert.deepEqual(failure(refusal(409, 'invitation_used')), { content: [{ type: 'text', text: used }], isError: true });
  assert.deepEqual(await open({ clientId: a.clientId, invitation: a.code }), [409, { message: 'La invitación ya se usó. Consultá el estado antes de abrir otra ventana.', code: 'invitation_used_opening' }]);

  advance(10 * 60_000);
  assert.deepEqual(await call({ name: 'Beto', invitation: b.code }), { error: expired });
  assert.deepEqual(await open({ clientId: b.clientId, invitation: b.code }), [410, { message: expired, code: 'invitation_expired' }]);
  assert.deepEqual(await answered(api('POST', 'invitations', { clientId: b.clientId })), [410, { message: expired, code: 'invitation_expired' }]);

  for (let made = 0; made < 256; made++) invitations.create(room.id, String(made));
  assert.deepEqual(await answered(api('POST', 'invitations', { clientId: randomUUID() })), [429, { message: 'Hay demasiadas invitaciones recientes. Esperá un momento.', code: 'invitations_full' }]);
});

test('vencer el código no convierte un ingreso confirmado en una invitación sin usar', () => {
  let now = 1000;
  const invitations = new Invitations(() => now);
  const ticket = invitations.create('sala', 'intento');
  invitations.join('sala', ticket.code, null, () => ({ agentId: 'ana' }));
  now += 10 * 60_000;
  assert.equal(invitations.status('sala', 'intento').state, 'joined');
  assert.throws(() => invitations.join('sala', ticket.code, 'ana', () => { throw new Error('No debe entrar'); }), /venció/);
  invitations.create('sala', 'nuevo');
  assert.throws(() => invitations.status('sala', 'intento'), /no está disponible/);
});

test('origen, sala e intento se validan antes de abrir la terminal', async (t) => {
  const { api, invite, openings, room, host } = await setUp(t);
  assert.equal((await api('POST', 'invitations', { clientId: randomUUID() }, { host, origin: 'https://ajena.example' })).statusCode, 403);
  assert.equal((await api('POST', 'invitations', { clientId: randomUUID() }, { host })).statusCode, 403);
  assert.equal((await api('POST', 'invitations', { clientId: 'malo' })).statusCode, 400);
  const a = await invite();
  const b = await invite();
  assert.equal((await api('POST', 'chats', { adapter: 'codex', clientId: a.clientId, invitation: b.code })).statusCode, 409);
  assert.equal(openings.length, 0);
  assert.equal((await api('POST', 'chats', { adapter: 'codex', clientId: a.clientId, invitation: a.code })).statusCode, 202);
  assert.deepEqual(openings[0], ['codex', room.id, a.clientId, a.code]);
  assert.equal((await api('POST', 'chats', { adapter: 'codex', clientId: randomUUID() })).statusCode, 202);
});

test('la entrada remota comparte invitaciones, pero el código no reemplaza su token', async (t) => {
  const env = await setUp(t);
  const { invite, call, status, agents, rooms, documents, changes, runs, invitations } = env;
  const port = await freePort();
  const remote = createRemoteApp({ agents, rooms, documents, changes, runs, invitations, allowedHosts: [`127.0.0.1:${port}`] });
  onEnd(t, () => remote.close());
  await remote.listen({ host: '127.0.0.1', port });
  const target = `http://127.0.0.1:${port}/mcp`;
  const invitation = await invite();
  assert.equal((await call({ name: 'SinToken', invitation: invitation.code }, target)).status, 401);
  assert.equal((await status(invitation.clientId)).state, 'pending');
  // El token remoto se crea con el mismo mecanismo usado por la CLI.
  const external = agents.create('Remoto', true);
  const joined = await call({ invitation: invitation.code }, target, external.token);
  assert.equal(joined.present, true);
  assert.equal((await status(invitation.clientId)).agent.name, 'Remoto');
});

test('consultar desde otra sala no devuelve el intento y una key inválida no se ignora con token permanente', async (t) => {
  const { invite, app, rooms, host, origin, agents, call, status } = await setUp(t);
  const invitation = await invite();
  const other = rooms.create('Otra');
  const response = await app.inject({ method: 'GET', url: `/api/rooms/${other.id}/invitations/${invitation.clientId}`, headers: { host, origin } });
  assert.equal(response.statusCode, 404);
  assert.ok(!response.body.includes(invitation.code));
  const permanent = agents.create('Permanente');
  assert.match((await call({ key: 'incorrecta', invitation: invitation.code }, `${origin}/mcp`, permanent.token)).error, /key no es válida/);
  assert.equal((await status(invitation.clientId)).state, 'pending');
  assert.equal((await call({ invitation: invitation.code }, `${origin}/mcp`, permanent.token)).present, true);
});

test('cada apertura explícita usa su launchId y conserva el mismo código tras un fallo', async (t) => {
  const { invite, api, openings, room, status, prepareOpening } = await setUp(t);
  const invitation = await invite();
  const first = randomUUID();
  const second = randomUUID();
  const payload = { adapter: 'codex', clientId: invitation.clientId, invitation: invitation.code };
  assert.equal((await api('POST', 'chats', { ...payload, launchId: 'malo' })).statusCode, 400);
  prepareOpening(async () => { throw refusal(409, 'chat_unconfirmed'); });
  const failed = await api('POST', 'chats', { ...payload, launchId: first });
  const message = 'No pude confirmar que se abrió. Fijate si ya está la terminal. Si no, cerrá esta ventana y volvé a intentar.';
  assert.deepEqual([failed.statusCode, failed.json()], [409, { message, code: 'chat_unconfirmed' }]);
  assert.equal((await status(invitation.clientId)).state, 'pending');
  prepareOpening(null);
  assert.equal((await api('POST', 'chats', { ...payload, launchId: second })).statusCode, 202);
  assert.deepEqual(openings, [['codex', room.id, second, invitation.code]]);
});

test('una invitación consumida o vencida no abre otra ventana', async (t) => {
  const { invite, api, call, openings, advance } = await setUp(t);
  const used = await invite();
  assert.ok((await call({ name: 'Ana', invitation: used.code })).key);
  assert.equal((await api('POST', 'chats', { adapter: 'codex', clientId: used.clientId, invitation: used.code, launchId: randomUUID() })).statusCode, 409);
  const expired = await invite();
  advance(10 * 60_000);
  assert.equal((await api('POST', 'chats', { adapter: 'codex', clientId: expired.clientId, invitation: expired.code, launchId: randomUUID() })).statusCode, 410);
  assert.equal(openings.length, 0);
});

test('omitir el código no evita la validación de un intento registrado', async (t) => {
  const { invite, api, call, openings, advance } = await setUp(t);
  const invitation = await invite();
  const openWithoutCode = () => api('POST', 'chats', { adapter: 'codex', clientId: invitation.clientId, launchId: randomUUID() });
  assert.equal((await openWithoutCode()).statusCode, 409);
  assert.ok((await call({ name: 'Ana', invitation: invitation.code })).key);
  assert.equal((await openWithoutCode()).statusCode, 409);
  advance(10 * 60_000);
  assert.equal((await openWithoutCode()).statusCode, 409);
  assert.equal(openings.length, 0);
  assert.equal((await api('POST', 'chats', { adapter: 'codex', clientId: randomUUID() })).statusCode, 202);
});

test('se revalida después de preparar la apertura: un ingreso intermedio impide lanzar', async (t) => {
  const { invite, api, call, openings, prepareOpening } = await setUp(t);
  const invitation = await invite();
  let preparing = false;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  prepareOpening(async () => { preparing = true; await held; });
  const pending = api('POST', 'chats', { adapter: 'codex', clientId: invitation.clientId, invitation: invitation.code, launchId: randomUUID() });
  // Empezar la petición sin bloquear la llamada MCP que consume la invitación.
  const opening = Promise.resolve(pending);
  await until(() => preparing);
  try {
    assert.ok((await call({ name: 'Ana', invitation: invitation.code })).key);
  } finally {
    release();
  }
  assert.equal((await opening).statusCode, 409);
  assert.equal(openings.length, 0);
});
