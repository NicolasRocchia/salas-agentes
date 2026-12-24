import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer, mergeConfig } from 'vite';
import config from '../vite.config.ts';
import { connect, freePort, onEnd, plain, startApp, until, upgradeStatus } from './helpers.ts';

const FOREIGN_ORIGIN = 'http://otra-web.example';

test('dos pestañas reciben los mismos mensajes en el mismo orden', async (t) => {
  const { app, rooms, host } = await startApp(t);
  const room = rooms.create('Pruebas');
  const tabs = [await connect(t, app, host), await connect(t, app, host)] as const;
  for (const tab of tabs) tab.subscribe(room.id);
  await until(() => tabs.every((tab) => tab.events().length === 1));

  const sent = Array.from({ length: 20 }, (_, index) => `mensaje ${index}`);
  await Promise.all(
    sent.map((body, index) =>
      app.inject({
        method: 'POST',
        url: `/api/rooms/${room.id}/messages`,
        headers: { host, origin: `http://${host}` },
        payload: { body, clientId: String(index) },
      }),
    ),
  );
  await until(() => tabs.every((tab) => tab.events().length === 21));

  const stored = plain(rooms.eventsSince(room.id, 0));
  assert.deepEqual(tabs[0].events(), stored);
  assert.deepEqual(tabs[1].events(), stored);
  assert.deepEqual(stored.slice(1).map((event) => event.body).sort(), [...sent].sort());
});

test('al reconectar llega solo lo pendiente, aunque otra sala haya avanzado', async (t) => {
  const { app, rooms, host } = await startApp(t);
  const [a, b] = [rooms.create('A'), rooms.create('B')];
  const post = (roomId: string, body: string) =>
    rooms.postMessage({ roomId, author: 'human', body, clientId: body }).event;

  const before = await connect(t, app, host);
  before.subscribe(a.id);
  post(a.id, 'a1');
  await until(() => before.events().length === 2);
  const lastSeen = before.events().at(-1)!.seq;
  before.close();

  const missed = post(a.id, 'a2');
  post(b.id, 'b1');

  const after = await connect(t, app, host);
  after.subscribe(a.id, lastSeen);
  await until(() => after.events().length === 1);
  const live = post(a.id, 'a3');
  post(b.id, 'b2');
  await until(() => after.events().length === 2);
  assert.deepEqual(after.events(), plain([missed, live]));
});

test('un mensaje no válido no corta la conexión', async (t) => {
  const { app, rooms, host } = await startApp(t);
  const room = rooms.create('Pruebas');
  const tab = await connect(t, app, host);
  tab.sendRaw('{roto');
  tab.sendRaw(JSON.stringify({ type: 'subscribe', roomId: room.id, since: -1 }));
  tab.subscribe('nada');
  tab.subscribe(room.id);
  await until(() => tab.events().length === 1);
  assert.deepEqual(tab.received.map((message) => message.type), ['error', 'error', 'error', 'events']);
});

test('la API valida los datos y responde reintentos y conflictos', async (t) => {
  const { app, host } = await startApp(t);
  const headers = { host, origin: `http://${host}` };
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload });

  assert.equal((await post('/api/rooms', { name: '   ' })).statusCode, 400);
  const created = await post('/api/rooms', { name: '  Pruebas ' });
  assert.equal(created.statusCode, 201);
  assert.equal(created.json().name, 'Pruebas');

  const url = `/api/rooms/${created.json().id}/messages`;
  const statuses = [];
  for (const payload of [
    { body: 'hola', clientId: 'a' },
    { body: 'hola', clientId: 'a' },
    { body: 'otro', clientId: 'a' },
    { body: ' \n ', clientId: 'b' },
    { body: 'hola' },
  ]) {
    statuses.push((await post(url, payload)).statusCode);
  }
  assert.deepEqual(statuses, [201, 200, 409, 400, 400]);
  assert.equal((await post('/api/rooms/nada/messages', { body: 'x', clientId: 'x' })).statusCode, 404);
});

test('un error que el programa reconoce llega con su código, y los demás solo con el mensaje', async (t) => {
  const { app, rooms, host } = await startApp(t);
  const url = `/api/rooms/${rooms.create('Pruebas').id}/messages`;
  const refused = async (payload: object) =>
    (await app.inject({ method: 'POST', url, headers: { host, origin: `http://${host}` }, payload })).json();

  await refused({ body: 'hola', clientId: 'a' });
  assert.deepEqual(await refused({ body: 'otro', clientId: 'a' }), { message: 'Ese client_id ya se usó con otro mensaje.', code: 'client_id_reused' });
  assert.deepEqual(await refused({ body: ' ', clientId: 'b' }), { message: 'Escribí algo o adjuntá una imagen.', code: 'empty_message' });
  const invalid = await refused({ body: 'sin identificador' });
  assert.deepEqual(Object.keys(invalid), ['message']);
  assert.match(invalid.message, /clientId/);
});

test('una sala que no está se rechaza con su código y con las que hay', async (t) => {
  const { app, rooms, host } = await startApp(t);
  const stop = async (room: string) => {
    const response = await app.inject({ method: 'POST', url: `/api/rooms/${room}/stop`, headers: { host, origin: `http://${host}` } });
    return [response.statusCode, response.json()];
  };

  assert.deepEqual(await stop('nada'), [404, { message: 'No existe esa sala.\nSalas disponibles:', code: 'room_not_found', values: { rooms: '' } }]);
  const listed = `\n- Pruebas (${rooms.create('Pruebas').id})`;
  assert.deepEqual(await stop('nada'), [404, { message: `No existe esa sala.\nSalas disponibles:${listed}`, code: 'room_not_found', values: { rooms: listed } }]);

  const twins = [rooms.create('Gemela'), rooms.create('Gemela')];
  const [status, shared] = await stop('gemela');
  assert.deepEqual([status, shared.code, Object.keys(shared.values)], [404, 'room_name_shared', ['rooms']]);
  assert.equal(shared.message, `Hay varias salas con ese nombre: usá el id.\nSalas disponibles:${shared.values.rooms}`);
  assert.deepEqual(shared.values.rooms.split('\n').sort(), ['', ...twins.map(({ id }) => `- Gemela (${id})`)].sort());
});

test('cada rechazo de la API llega con su código', async (t) => {
  const { app, rooms, host } = await startApp(t);
  const origin = `http://${host}`;
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, headers: Record<string, string> = { origin }) => {
    const response = await app.inject({ method, url: `/api/${path}`, headers: { host, ...headers }, ...(payload && { payload }) });
    return [response.statusCode, response.json()];
  };
  const room = rooms.create('Pruebas');
  const mesa = rooms.create('Mesa', undefined, true);
  const clientId = '11111111-1111-4111-8111-111111111111';
  const gone = [404, { message: 'Ese agente no está en la sala.', code: 'agent_not_in_room' }];
  for (const [answer, expected] of [
    [await call('POST', 'rooms', { name: 'x' }, {}), [403, { message: 'Origen no permitido.', code: 'origin_not_allowed' }]],
    [await call('POST', `rooms/${room.id}/attachments`, { no: 'es un archivo' }), [415, { message: 'Mandá la imagen como archivo.', code: 'image_not_file' }]],
    [await call('PUT', `rooms/${room.id}/alerts`, { level: 'never' }), [403, { message: 'Los avisos de Windows se eligen desde la app de Salas.', code: 'alerts_app_only' }]],
    [await call('GET', 'connections/codex'), [403, { message: 'Para conectar con un botón, usá la app de Salas.', code: 'connections_app_only' }]],
    [await call('POST', `rooms/${room.id}/chats`, { adapter: 'codex', clientId }), [409, { message: 'Abrí Salas en la app de Windows para iniciar un chat.', code: 'chat_app_only' }]],
    [await call('POST', 'pick-folder'), [404, { message: 'Escribí la ruta: el selector solo está en la app de escritorio.', code: 'picker_app_only' }]],
    [await call('POST', `rooms/${mesa.id}/agents`, { name: 'Claude', adapter: 'claude-code', model: null }), [409, { message: 'A una mesa se entra con una credencial de invitado.', code: 'metasala_entry' }]],
    [await call('POST', `rooms/${mesa.id}/stop`), [409, { message: 'Una mesa no se detiene, porque solo la persona podría reanudarla y ahí no escribe. Pausala.', code: 'metasala_no_stop' }]],
    [await call('DELETE', `rooms/${mesa.id}/agents/nadie`), [409, { message: 'Las salas de una mesa se quitan desde «Mesa».', code: 'metasala_rooms_removal' }]],
    [await call('PATCH', `rooms/${room.id}/agents/nadie`, { muted: true }), gone],
    [await call('PATCH', `rooms/${room.id}/agents/nadie`, { role: 'Revisa' }), gone],
    [await call('PATCH', `rooms/${room.id}/agents/nadie`, { readsRepo: true }), gone],
    [await call('DELETE', `rooms/${room.id}/agents/nadie`), gone],
    [
      await call('POST', `rooms/${mesa.id}/messages`, { body: 'hola', clientId }),
      [409, { message: 'En una mesa no se escribe: se le habla desde la sala que pertenece a ella.', code: 'metasala_no_writing' }],
    ],
  ]) {
    assert.deepEqual(answer, expected);
  }
});

test('un fallo del servidor llega con su código y sin el detalle', async (t) => {
  const { app, rooms, host } = await startApp(t);
  const url = `/api/rooms/${rooms.create('Pruebas').id}/messages`;
  const logged = t.mock.method(console, 'error', () => {});
  t.mock.method(rooms, 'postMessage', () => {
    throw new Error('detalle interno');
  });
  const response = await app.inject({ method: 'POST', url, headers: { host, origin: `http://${host}` }, payload: { body: 'hola', clientId: 'a' } });
  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.json(), { message: 'Error interno del servidor.', code: 'internal' });
  assert.equal(logged.mock.callCount(), 1);
});

test('rechaza hosts y orígenes ajenos por HTTP', async (t) => {
  const { app, rooms, host, origin } = await startApp(t);
  const status = async (method: 'GET' | 'POST', headers: Record<string, string>) =>
    (await app.inject({ method, url: '/api/rooms', headers, ...(method === 'POST' && { payload: { name: 'x' } }) }))
      .statusCode;

  assert.equal(await status('GET', { host }), 200);
  assert.equal(await status('GET', { host, origin: FOREIGN_ORIGIN }), 403);
  assert.equal(await status('GET', { host: 'otra-web.example' }), 403);
  assert.equal(await status('POST', { host }), 403);
  assert.equal(await status('POST', { host, origin: 'null' }), 403);
  assert.equal(await status('POST', { host, origin: FOREIGN_ORIGIN }), 403);
  assert.deepEqual(rooms.list(), []);
  assert.equal(await status('POST', { host, origin }), 201);
});

test('rechaza el WebSocket de otro origen', async (t) => {
  const { origin } = await startApp(t);
  const url = `${origin}/ws`;
  assert.equal(await upgradeStatus(url, { Origin: origin }), 101);
  assert.equal(await upgradeStatus(url, { Origin: FOREIGN_ORIGIN }), 403);
  assert.equal(await upgradeStatus(url, { Origin: 'null' }), 403);
  assert.equal(await upgradeStatus(url, {}), 403);
  assert.equal(await upgradeStatus(url, { Origin: origin, Host: 'otra-web.example' }), 403);
});

test('el proxy de Vite no esquiva el control de origen', async (t) => {
  const webPort = await freePort();
  const webHost = `127.0.0.1:${webPort}`;
  const { origin: target, rooms } = await startApp(t, [webHost]);
  const vite = await createServer(
    mergeConfig(config, {
      configFile: false,
      logLevel: 'silent',
      server: { port: webPort, proxy: { '/api': { target }, '/ws': { target } } },
    }),
  );
  await vite.listen();
  onEnd(t, () => vite.close());

  const webOrigin = `http://${webHost}`;
  const page = await fetch(webOrigin);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-security-policy'), "frame-ancestors 'none'");
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(await upgradeStatus(`${webOrigin}/ws`, { Origin: webOrigin }), 101);
  assert.equal(await upgradeStatus(`${webOrigin}/ws`, { Origin: FOREIGN_ORIGIN }), 403);

  const create = (origin: string) =>
    fetch(`${webOrigin}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ name: 'x' }),
    });
  assert.equal((await create(FOREIGN_ORIGIN)).status, 403);
  assert.equal(rooms.list().length, 0);
  assert.equal((await create(webOrigin)).status, 201);
});
