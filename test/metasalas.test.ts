import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { MetasalaStatus, Room, RoomEvent } from '../src/shared/types.ts';
import { startServer } from '../src/server/server.ts';
import { stopLeftovers, Tunnel, type Outlet } from '../src/server/tunnel.ts';
import { createRemoteApp } from '../src/server/remote.ts';
import { MESA_PROTOCOL, WINDOW_HEADER } from '../src/shared/network.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import { createServer, type RequestListener } from 'node:http';
import { once } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { Bridge, RemoteUp, type Up, type UpMessage } from '../src/server/bridge.ts';
import { refusal, relayed, RequestError } from '../src/server/errors.ts';
import { Door } from '../src/server/door.ts';
import { Metasalas } from '../src/server/metasalas.ts';
import { MAX_MESSAGE_CHARS } from '../src/shared/types.ts';
import { viewsOf } from '../src/web/metasala.ts';
import { freePort, onEnd, openRooms, tempDir, until } from './helpers.ts';

type Json = Record<string, any>;

const sameMachine = (publicPort: number): Outlet => ({ state: { url: `http://127.0.0.1:${publicPort}`, problem: null }, start() {}, stop() {} });

async function pc(t: TestContext, dataDir = tempDir(t), ports?: { port: number; remotePort: number }, tunnel = sameMachine) {
  const { port, remotePort } = ports ?? { port: await freePort(), remotePort: await freePort() };
  const server = await startServer({ dataDir, port, remotePort, tunnel, offeredLanguages: ['es'] });
  let open = true;
  const close = async () => {
    if (open) await server.close();
    open = false;
  };
  onEnd(t, close);
  const origin = `http://127.0.0.1:${port}`;
  const person = async (method: string, path: string, body?: Json): Promise<Json> => {
    const response = await fetch(`${origin}/api/${path}`, {
      method,
      headers: { Origin: origin, ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { http: response.status, ...((await response.json()) as Json) };
  };
  const { rooms } = server;
  const lowered = (roomId: string) => rooms.eventsSince(roomId, 0).filter(({ metasala }) => metasala);
  const texts = (events: RoomEvent[]) => events.map(({ body, metasala }) => `${metasala?.voice}: ${body}`);
  return { rooms, origin, person, lowered, texts, close, dataDir, ports: { port, remotePort } };
}

const newRoom = async (person: Awaited<ReturnType<typeof pc>>['person'], name: string) => (await person('POST', 'rooms', { name })) as unknown as Room;
const raise = (person: Awaited<ReturnType<typeof pc>>['person'], roomId: string, body: string) =>
  person('POST', `rooms/${roomId}/raises`, { body, clientId: crypto.randomUUID() });
const statusOf = async (person: Awaited<ReturnType<typeof pc>>['person'], roomId: string) =>
  (await person('GET', `rooms/${roomId}/metasala`)).status as MetasalaStatus | null;
const rejection = ({ http, code, message }: Json) => [http, code, message];
const ALREADY = [409, 'metasala_already', 'Esta sala ya pertenece a una mesa. Para cambiarla, salí antes de esa.'];
const HOST_ONLY = [409, 'metasala_host_only', 'Eso lo hace la sala que creó la mesa.'];
const LEFT_MEANWHILE = [409, 'metasala_left_meanwhile', 'La sala salió de la mesa mientras se conectaba. No se volvió a unir.'];
const VOICE_MISSING = [404, 'metasala_voice_missing', 'Esa sala no está en esta mesa.'];
const CODE_INVALID = [400, 'metasala_code_invalid', 'Ese código de invitación no es válido. Copialo entero, como te lo pasaron.'];
const CODE_VERSION = [
  400,
  'metasala_code_version',
  'Ese código lo generó otra versión de Salas. Las dos PCs tienen que tener la misma: actualizalas y pedí un código nuevo.',
];
const CODE_OTHER_VOICE = [
  409,
  'metasala_code_other_voice',
  'Ese código es de otra sala de la mesa. Si a esta la quitaron y la volvieron a invitar, salí de la mesa y entrá de nuevo con ese código.',
];
const EXPIRED = { message: 'La invitación ya no vale. Pedile una nueva a quien creó la mesa.', code: 'metasala_invitation_expired' };
const UNREACHABLE = { message: 'No se pudo llegar a la PC que guarda la mesa. Puede estar apagada o haber cambiado de dirección.', code: 'metasala_unreachable' };
const OTHER_IDENTITY = { message: 'La mesa respondió como otra sala. Pedile un código nuevo a quien la creó.', code: 'metasala_other_identity' };
const refusedJoin = ({ http, code, message, values }: Json) => [http, code, message, values];
const joinFailed = (reason: Json) => [409, 'metasala_join_failed', `No se pudo entrar a la mesa. ${reason.message}`, { reason }];

async function eventually(condition: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('La condición no se cumplió a tiempo.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const expired = (person: Awaited<ReturnType<typeof pc>>['person'], roomId: string) =>
  eventually(async () => isDeepStrictEqual((await statusOf(person, roomId))?.problem, EXPIRED));

async function twoRooms(t: TestContext) {
  const nico = await pc(t);
  const ana = await pc(t);
  const ofNico = await newRoom(nico.person, 'Sala de Nico');
  const ofAna = await newRoom(ana.person, 'Sala de Ana');
  assert.equal((await nico.person('POST', `rooms/${ofNico.id}/metasala`)).status.role, 'host');
  await eventually(async () => (await statusOf(nico.person, ofNico.id))?.outlet?.ready === true);
  const { code, name } = await nico.person('POST', `rooms/${ofNico.id}/metasala/invitations`, { name: 'Sala de Ana' });
  assert.equal(name, 'Sala-de-Ana');
  return { nico, ana, ofNico, ofAna, code: code as string };
}

test('una sala crea la mesa, otra se suma con el código y las dos ven la misma conversación', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  assert.equal((await nico.person('GET', 'rooms')).http, 200);
  assert.deepEqual(nico.rooms.find(ofNico.id).participants.filter(({ convenes }) => convenes).map(({ name }) => name), ['Mesa']);

  await raise(nico.person, ofNico.id, 'Antes de que entre Ana');
  await until(() => nico.lowered(ofNico.id).length === 1);

  const joined = await ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code });
  assert.deepEqual([joined.http, joined.status.role], [200, 'member']);
  await until(() => ana.lowered(ofAna.id).length === 1);
  const [history] = ana.lowered(ofAna.id);
  assert.deepEqual([history!.metasala!.voice, history!.body, history!.called], ['Sala-de-Nico', 'Antes de que entre Ana', []]);

  await raise(ana.person, ofAna.id, 'Hola desde la sala de Ana');
  await until(() => nico.lowered(ofNico.id).length === 2 && ana.lowered(ofAna.id).length === 2);
  await raise(nico.person, ofNico.id, 'Recibido');
  await until(() => nico.lowered(ofNico.id).length === 3 && ana.lowered(ofAna.id).length === 3);

  const conversation = ['Sala-de-Nico: Antes de que entre Ana', 'Sala-de-Ana: Hola desde la sala de Ana', 'Sala-de-Nico: Recibido'];
  assert.deepEqual(nico.texts(nico.lowered(ofNico.id)), conversation);
  assert.deepEqual(ana.texts(ana.lowered(ofAna.id)), conversation);
  assert.deepEqual(ana.lowered(ofAna.id).map(({ metasala, direct }) => [metasala!.own, direct]), [[false, true], [true, true], [false, true]]);
  await eventually(async () => (await statusOf(ana.person, ofAna.id))?.connected === true);
  const { voices, ...status } = (await statusOf(nico.person, ofNico.id))!;
  assert.deepEqual(status, { role: 'host', connected: true, problem: null, outlet: { ready: true, problem: null } });
  assert.deepEqual(voices.map(({ name, joined }) => [name, joined]), [['Sala-de-Ana', true]]);
  assert.deepEqual((await statusOf(ana.person, ofAna.id))!.voices, []);
  assert.equal((await nico.person('GET', 'rooms')).http, 200);
});

test('una sala que pertenece a una mesa no se archiva hasta que salga', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  await ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code });
  for (const { person, id } of [{ person: nico.person, id: ofNico.id }, { person: ana.person, id: ofAna.id }]) {
    const refused = await person('POST', `rooms/${id}/archive`);
    assert.deepEqual(rejection(refused), [409, 'archive_in_metasala', 'Esta sala pertenece a una mesa. Para archivarla, salí antes de la mesa.']);
  }
  const table = nico.rooms.list().find(({ metasala }) => metasala)!;
  assert.equal((await nico.person('POST', `rooms/${table.id}/archive`)).code, 'archive_in_metasala');
  assert.ok([...nico.rooms.list(), ...ana.rooms.list()].every(({ archived, status }) => !archived && status !== 'stopped'));

  await ana.person('DELETE', `rooms/${ofAna.id}/metasala`);
  assert.equal((await ana.person('POST', `rooms/${ofAna.id}/archive`)).archived, true);
  assert.equal((await ana.person('POST', `rooms/${ofAna.id}/metasala`)).code, 'room_archived');
});

test('la mesa lleva el nombre de la sala que la creó, recortado a 80 posiciones sin partir un carácter visible', async (t) => {
  const { person, rooms } = await pc(t);
  for (const name of ['Planes', `${'x'.repeat(71)}🐝`]) {
    const room = await newRoom(person, name);
    assert.equal((await person('POST', `rooms/${room.id}/metasala`)).status.role, 'host');
  }
  const tables = rooms.list().filter(({ metasala }) => metasala);
  assert.deepEqual(tables.map(({ name }) => name).sort(), ['Mesa de Planes', `Mesa de ${'x'.repeat(71)}`]);
});

test('al reiniciar la app el puente sigue donde estaba, sin duplicar', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  await ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code });
  await raise(ana.person, ofAna.id, 'Uno');
  await until(() => nico.lowered(ofNico.id).length === 1 && ana.lowered(ofAna.id).length === 1);

  await ana.close();
  await raise(nico.person, ofNico.id, 'Dos, con Ana apagada');
  await until(() => nico.lowered(ofNico.id).length === 2);
  const back = await pc(t, ana.dataDir, ana.ports);
  await until(() => back.lowered(ofAna.id).length === 2);
  await raise(back.person, ofAna.id, 'Tres');
  await until(() => nico.lowered(ofNico.id).length === 3 && back.lowered(ofAna.id).length === 3);
  assert.deepEqual(back.texts(back.lowered(ofAna.id)), ['Sala-de-Ana: Uno', 'Sala-de-Nico: Dos, con Ana apagada', 'Sala-de-Ana: Tres']);
  assert.deepEqual(nico.texts(nico.lowered(ofNico.id)), back.texts(back.lowered(ofAna.id)));
});

test('un código roto, uno vencido o una sala que ya pertenece a otra se rechazan con un motivo', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  const join = (sent: string, roomId = ofAna.id) => ana.person('POST', `rooms/${roomId}/metasala/join`, { code: sent });

  assert.deepEqual(rejection(await join('cualquier cosa')), CODE_INVALID);
  const outside = `mesa-${Buffer.from(JSON.stringify({ u: 'http://example.com', r: 'x', t: 'y' })).toString('base64url')}`;
  assert.deepEqual(rejection(await join(outside)), CODE_INVALID);

  const renewed = await nico.person('POST', `rooms/${ofNico.id}/metasala/invitations`, { name: 'Sala de Ana' });
  assert.match((await join(code)).message, /La invitación ya no vale/);
  assert.equal(await statusOf(ana.person, ofAna.id), null);
  assert.equal((await join(renewed.code)).http, 200);

  assert.deepEqual(rejection(await ana.person('POST', `rooms/${ofAna.id}/metasala`)), ALREADY);
  assert.deepEqual(rejection(await ana.person('POST', `rooms/${ofAna.id}/metasala/invitations`, { name: 'Otra' })), HOST_ONLY);
  assert.deepEqual(rejection(await nico.person('POST', `rooms/${ofNico.id}/metasala/join`, { code: renewed.code })), ALREADY);
  assert.deepEqual(rejection(await nico.person('POST', `rooms/${ofNico.id}/metasala/invitations`, { voiceId: 'no-existe' })), VOICE_MISSING);
  const loose = (await newRoom(ana.person, 'Suelta')).id;
  const [unsent, unleft] = [await raise(ana.person, loose, 'nada'), await ana.person('DELETE', `rooms/${loose}/metasala`)];
  assert.deepEqual([unsent.http, unsent.code, unsent.message], [409, 'not_in_metasala', 'Esta sala no pertenece a una mesa.']);
  assert.deepEqual([unleft.http, unleft.code, unleft.message], [404, 'not_in_metasala', 'Esta sala no pertenece a una mesa.']);
  const nowhere = await raise(ana.person, 'no-existe', 'nada');
  assert.deepEqual([nowhere.http, nowhere.code, nowhere.message], [404, 'room_missing', 'La sala no existe.']);
});

test('salir de la mesa corta el puente y deja la sala libre para otra', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  await ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code });
  await eventually(async () => (await statusOf(ana.person, ofAna.id))?.connected === true);

  assert.equal((await ana.person('DELETE', `rooms/${ofAna.id}/metasala`)).http, 200);
  assert.equal(await statusOf(ana.person, ofAna.id), null);
  assert.equal(ana.rooms.find(ofAna.id).participants.some(({ convenes }) => convenes), false);
  await raise(nico.person, ofNico.id, 'Ya no llega');
  await until(() => nico.lowered(ofNico.id).length === 1);
  assert.equal(ana.lowered(ofAna.id).length, 0);

  const link = nico.rooms.find(ofNico.id).participants.find(({ convenes }) => convenes)!;
  await nico.person('DELETE', `rooms/${ofNico.id}/agents/${link.id}`);
  await raise(nico.person, ofNico.id, 'sin vínculo').catch(() => {});
  await eventually(async () => (await statusOf(nico.person, ofNico.id)) === null);
});

test('al pasar a otra mesa, la conversación de la anterior no es parte de la nueva', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  await ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code });
  await raise(nico.person, ofNico.id, 'En la primera mesa');
  await until(() => ana.lowered(ofAna.id).length === 1);
  const shown = () => viewsOf(ana.rooms.eventsSince(ofAna.id, 0), ana.rooms.find(ofAna.id).linkedSince!).metasala.map(({ body }) => body);
  assert.deepEqual(shown(), ['En la primera mesa']);

  await ana.person('DELETE', `rooms/${ofAna.id}/metasala`);
  assert.equal(ana.rooms.find(ofAna.id).linkedSince, null);
  assert.equal((await ana.person('POST', `rooms/${ofAna.id}/metasala`)).status.role, 'host');
  assert.deepEqual(ana.lowered(ofAna.id).map(({ body }) => body), ['En la primera mesa']);
  assert.deepEqual(shown(), []);

  await raise(ana.person, ofAna.id, 'En la mesa nueva');
  await until(() => ana.lowered(ofAna.id).length === 2);
  assert.deepEqual(shown(), ['En la mesa nueva']);
});

test('con un código nuevo la sala se reconecta sin repetir la conversación, y dos pedidos a la vez la vinculan una sola vez', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  const join = (sent: string) => ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code: sent });
  const both = await Promise.all([join(code), join(code)]);
  assert.deepEqual(both.map(({ http }) => http).sort(), [200, 409]);
  assert.deepEqual(rejection(both.find(({ http }) => http === 409)!), [409, 'metasala_joining', 'Esta sala ya se está uniendo a una mesa. Esperá a que termine.']);
  await raise(nico.person, ofNico.id, 'Uno');
  await until(() => ana.lowered(ofAna.id).length === 1);

  const renewed = await nico.person('POST', `rooms/${ofNico.id}/metasala/invitations`, { name: 'Sala de Ana' });
  await raise(nico.person, ofNico.id, 'Dos, con el código vencido');
  await expired(ana.person, ofAna.id);
  assert.deepEqual(await statusOf(ana.person, ofAna.id), { role: 'member', connected: false, problem: EXPIRED, outlet: null, voices: [] });
  assert.equal(ana.lowered(ofAna.id).length, 1);

  assert.equal((await join(renewed.code)).http, 200);
  await until(() => ana.lowered(ofAna.id).length === 2);
  await eventually(async () => (await statusOf(ana.person, ofAna.id))?.connected === true);
  assert.deepEqual(ana.texts(ana.lowered(ofAna.id)), ['Sala-de-Nico: Uno', 'Sala-de-Nico: Dos, con el código vencido']);
  assert.equal(ana.rooms.find(ofAna.id).participants.filter(({ convenes }) => convenes).length, 1);
});

test('el túnel toma la dirección de lo que imprime el programa y avisa si el programa no está o se corta', async (t) => {
  const script = join(tempDir(t), 'falso.mjs');
  writeFileSync(script, `console.error('INF |  https://uno-dos-tres.trycloudflare.com  |'); setInterval(() => {}, 1000);`);
  let asked = '';
  const tunnel = new Tunnel({
    port: 4311,
    command: process.execPath,
    args: (origin, host) => [script, origin, host],
    published: async (url) => {
      asked = url;
    },
  });
  onEnd(t, () => tunnel.stop());
  tunnel.start();
  await until(() => tunnel.state.url !== null);
  assert.deepEqual(tunnel.state, { url: 'https://uno-dos-tres.trycloudflare.com', problem: null });
  assert.equal(asked, 'https://uno-dos-tres.trycloudflare.com');
  await tunnel.stop();
  assert.deepEqual(tunnel.state, { url: null, problem: null });

  const told = async (broken: Tunnel) => {
    onEnd(t, () => broken.stop());
    broken.start();
    await until(() => broken.state.problem !== null);
    const { url, problem } = broken.state;
    return [url, problem!.statusCode, problem!.problem];
  };
  assert.deepEqual(await told(new Tunnel({ port: 4311, command: 'un-programa-que-no-existe', retryMs: 60_000 })), [
    null,
    409,
    {
      message: 'No encontré cloudflared, el programa que abre la salida a internet. Si instalaste Salas, volvé a instalarla. Si la corrés desde el código, instalá cloudflared.',
      code: 'metasala_outlet_missing',
    },
  ]);
  const quits = join(tempDir(t), 'termina.mjs');
  writeFileSync(quits, '');
  assert.deepEqual(await told(new Tunnel({ port: 4311, command: process.execPath, args: () => [quits], retryMs: 60_000 })), [
    null,
    409,
    { message: 'Se cortó la salida a internet. Reintentando.', code: 'metasala_outlet_cut' },
  ]);
});

const tokenOf = (code: string): string => JSON.parse(Buffer.from(code.slice('mesa-'.length), 'base64url').toString('utf8')).t;

const calling = (url: string, token: string, tool: string, args: object = {}, path = '/mcp') =>
  fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
  });

async function asAgent(url: string, token: string, tool: string, args: object = {}): Promise<number> {
  const response = await calling(url, token, tool, args);
  await response.text();
  return response.status;
}

async function turnedAway(url: string, token: string, path = '/mcp') {
  const response = await calling(url, token, 'rooms_list', {}, path);
  return [response.status, response.headers.get('retry-after'), await response.json()];
}

test('la entrada que sale a internet solo acepta a las voces de una mesa', async (t) => {
  const local = openRooms(tempDir(t));
  const voices = new Set<string>();
  const door = new Door({ remote: local, tunnel: sameMachine, isVoice: (agentId) => voices.has(agentId) });
  onEnd(t, async () => {
    await door.stop();
    local.db.close();
  });
  door.start();
  await until(() => door.state.url !== null);
  const url = door.state.url!;
  const meta = local.rooms.create('Arriba', undefined, true);
  const common = local.rooms.create('Común');
  const voice = local.agents.createGuest('Sala-de-Ana', meta.id);
  const former = local.agents.createGuest('Sala-de-Beto', meta.id);
  voices.add(voice.id);

  assert.equal(await asAgent(url, voice.token, 'room_join', { room: meta.id }), 200);
  assert.equal(await asAgent(url, former.token, 'room_join', { room: meta.id }), 401);
  assert.equal(await asAgent(url, local.agents.create('Grok', true).token, 'rooms_list'), 401);
  assert.equal(await asAgent(url, local.agents.createGuest('Visita', common.id).token, 'room_join', { room: common.id }), 401);
  assert.equal((await fetch(`${url}/api/rooms`)).status, 404);

  await door.stop();
  assert.equal(door.state.url, null);
  await assert.rejects(asAgent(url, voice.token, 'room_join', { room: meta.id }));
});

test('si la sala no deja entrar al vínculo, crear la mesa falla sin dejar nada a medias', async (t) => {
  const local = openRooms(tempDir(t));
  const metasalas = new Metasalas({ ...local, outlet: sameMachine(1) });
  onEnd(t, async () => {
    await metasalas.close();
    local.db.close();
  });
  const room = local.rooms.create('Llena');
  const externals = Array.from({ length: 10 }, (_, index) => local.agents.create(`Externo-${index}`).id);
  for (const id of externals) local.rooms.join(room.id, id);

  assert.throws(() => metasalas.create(room.id), {
    statusCode: 409,
    code: 'room_externals_full',
    message: 'La sala ya tiene 10 agentes conectados por su cuenta. La persona puede quitar alguno.',
  });
  assert.equal(metasalas.status(room.id), null);
  assert.equal(local.rooms.list().length, 1);
  local.rooms.leave(room.id, externals[0]!, 'human');
  assert.equal(metasalas.create(room.id).role, 'host');

  const convened = local.rooms.create('Con un participante que la une a una mesa');
  local.agents.createGuest('Convocante', convened.id, true);
  assert.throws(() => metasalas.create(convened.id), {
    statusCode: 409,
    code: 'metasala_convener_present',
    message: 'Esa sala ya pertenece a una mesa. Para cambiarla, quitá antes a su participante.',
  });
  assert.equal(metasalas.status(convened.id), null);
});

test('sin salida a internet no se invita, y un vínculo de una versión anterior no se reconecta', async (t) => {
  const local = openRooms(tempDir(t));
  const outlet = { state: { url: null, problem: null } as Outlet['state'], start() {}, stop() {} };
  const metasalas = new Metasalas({ ...local, outlet });
  onEnd(t, async () => {
    await metasalas.close();
    local.db.close();
  });
  const refusedBy = async (action: () => unknown) => {
    const { statusCode, code, message } = await Promise.resolve().then(action).then(() => assert.fail('no se rechazó'), (error: RequestError) => error);
    return [statusCode, code, message];
  };
  const ofNico = local.rooms.create('Sala de Nico');
  metasalas.create(ofNico.id);
  const invite = () => metasalas.invite(ofNico.id, { name: 'Sala de Ana' });

  assert.deepEqual(await refusedBy(invite), [409, 'metasala_outlet_opening', 'La salida a internet todavía se está abriendo. Probá de nuevo en unos segundos.']);
  assert.deepEqual(metasalas.status(ofNico.id)!.outlet, { ready: false, problem: null });
  outlet.state = { url: null, problem: refusal(409, 'metasala_outlet_cut') };
  assert.deepEqual(await refusedBy(invite), [409, 'metasala_outlet_cut', 'Se cortó la salida a internet. Reintentando.']);
  assert.deepEqual(metasalas.status(ofNico.id)!.outlet, { ready: false, problem: { message: 'Se cortó la salida a internet. Reintentando.', code: 'metasala_outlet_cut' } });
  outlet.state = { url: 'http://127.0.0.1:1', problem: null };
  assert.equal(invite().name, 'Sala-de-Ana');

  const old = local.rooms.create('Sala vieja');
  const link = local.agents.create('Vinculo').id;
  local.db.prepare(`INSERT INTO metasala_links (room_id, role, link_id, meta_room, url, token) VALUES (?, 'member', ?, 'la-mesa', 'http://127.0.0.1:1', 'x')`).run(old.id, link);
  const code = pack({ v: 1, u: 'http://127.0.0.1:1', r: 'la-mesa', t: 'x', a: 'una-voz' });
  assert.deepEqual(await refusedBy(() => metasalas.join(old.id, code)), [
    409,
    'metasala_old_link',
    'Esta sala se unió a la mesa con una versión anterior de Salas. Salí de la mesa y entrá de nuevo con el código.',
  ]);
});

test('volver a invitar a la misma sala deja sin efecto el código anterior, aunque su nombre haya quedado con número', async (t) => {
  const local = openRooms(tempDir(t));
  const metasalas = new Metasalas({ ...local, outlet: sameMachine(1) });
  onEnd(t, async () => {
    await metasalas.close();
    local.db.close();
  });
  const ofNico = local.rooms.create('Sala de Nico');
  metasalas.create(local.rooms.create('Sala de Ana').id);
  metasalas.create(ofNico.id);

  const first = metasalas.invite(ofNico.id, { name: 'Sala de Ana' });
  assert.equal(first.name, 'Sala-de-Ana-2');
  const id = metasalas.status(ofNico.id)!.voices[0]!.id;
  const second = metasalas.invite(ofNico.id, { voiceId: id });
  assert.equal(second.name, 'Sala-de-Ana-2');
  assert.equal(local.agents.idByToken(tokenOf(first.code)), undefined);

  assert.equal(local.agents.idByToken(tokenOf(second.code)), id);
  assert.equal(metasalas.invite(ofNico.id, { name: 'Sala de Beto' }).name, 'Sala-de-Beto');

  // Por nombre renueva solo a quien se llama así: «Sala de Ana» no es «Sala-de-Ana-2», que conserva su código.
  assert.equal(metasalas.invite(ofNico.id, { name: 'Sala de Ana' }).name, 'Sala-de-Ana-3');
  assert.equal(local.agents.idByToken(tokenOf(second.code)), id);
  assert.equal(metasalas.invite(ofNico.id, { name: 'sala-de-beto' }).name, 'Sala-de-Beto');
  assert.deepEqual(metasalas.status(ofNico.id)!.voices.map(({ name, joined }) => [name, joined]), [['Sala-de-Ana-2', false], ['Sala-de-Beto', false], ['Sala-de-Ana-3', false]]);

  const long = metasalas.invite(ofNico.id, { name: 'Una sala con un nombre larguísimo que no entra' });
  metasalas.removeVoice(ofNico.id, local.agents.idByToken(tokenOf(long.code))!);
  const numbered = metasalas.invite(ofNico.id, { name: 'Una sala con un nombre larguísimo que no entra' });
  assert.equal(numbered.name, `${long.name}-2`);
  const renewed = metasalas.invite(ofNico.id, { name: numbered.name });
  assert.equal(renewed.name, numbered.name);
  assert.equal(local.agents.idByToken(tokenOf(numbered.code)), undefined);
  assert.equal(metasalas.status(ofNico.id)!.voices.filter(({ name }) => name.startsWith(long.name)).length, 1);
});

test('una entrega que se repite después de un corte no traba lo que viene atrás', async (t) => {
  const local = openRooms(tempDir(t));
  onEnd(t, () => local.db.close());
  const room = local.rooms.create('Abajo');
  const link = local.agents.createGuest('Metasala', room.id, true);
  local.rooms.join(room.id, link.id);
  const above: UpMessage[] = [
    { seq: 5, voice: 'Otra-sala', own: true, body: 'Esto no lo mandó esta sala', direct: true },
    { seq: 6, voice: 'Otra-sala', own: false, body: 'Y esto sigue', direct: true },
  ];
  const up: Up = {
    join: async () => 0,
    read: async (since) => ({ messages: above.filter(({ seq }) => seq > since), next: 6, more: false }),
    send: async () => {},
    changed: (signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true })),
    close() {},
  };
  const lowered = () => local.rooms.eventsSince(room.id, 0).filter(({ metasala }) => metasala).map(({ body, metasala }) => [body, metasala!.own]);
  const fromTheStart = async () => {
    const bridge = new Bridge({ rooms: local.rooms, roomId: room.id, linkId: link.id, up, cursors: { lowered: 0, raised: 0 }, caughtUp: true, save: () => {}, onGone: () => {}, retryMs: 10 });
    bridge.start();
    await until(() => bridge.problem === null);
    bridge.stop();
  };

  await fromTheStart();
  assert.deepEqual(lowered(), [['Esto no lo mandó esta sala', false], ['Y esto sigue', false]]);
  await fromTheStart();
  above[0] = { ...above[0]!, body: 'El mismo número con otro texto' };
  await fromTheStart();
  assert.deepEqual(lowered(), [['Esto no lo mandó esta sala', false], ['Y esto sigue', false]]);
});

function setUpLowering(t: TestContext, above: UpMessage[]) {
  const { rooms, agents, db } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const room = rooms.create('Abajo');
  const link = agents.createGuest('Metasala', room.id, true);
  rooms.join(room.id, link.id);
  const up: Up = {
    join: async () => 0,
    read: async (since) => ({ messages: above.filter(({ seq }) => seq > since), next: above.at(-1)!.seq, more: false }),
    send: async () => {},
    changed: (signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true })),
    close() {},
  };
  const saved: number[] = [];
  const bridge = () =>
    new Bridge({ rooms, roomId: room.id, linkId: link.id, up, cursors: { lowered: 0, raised: 0 }, caughtUp: true, save: ({ lowered }) => saved.push(lowered), onGone: () => {}, retryMs: 10 });
  const lowered = () => rooms.eventsSince(room.id, 0).filter(({ metasala }) => metasala).map(({ body, metasala }) => [body, metasala!.own]);
  return { rooms, room, link, bridge, lowered, saved };
}

test('la mesa reconoce por el código lo que la sala rechaza, no por el texto del error', async (t) => {
  const above: UpMessage[] = [
    { seq: 5, voice: 'Otra-sala', own: true, body: 'Esto no lo mandó esta sala', direct: true },
    { seq: 6, voice: 'Otra-sala', own: false, body: 'Y esto sigue', direct: true },
  ];
  const { rooms, bridge, lowered } = setUpLowering(t, above);
  const post = rooms.postMessage.bind(rooms);
  t.mock.method(rooms, 'postMessage', (...args: Parameters<typeof post>) => {
    try {
      return post(...args);
    } catch (error) {
      throw error instanceof RequestError ? Object.assign(error, { message: 'The same refusal, worded differently.' }) : error;
    }
  });
  const fromTheStart = async () => {
    const running = bridge();
    running.start();
    await until(() => running.problem === null);
    running.stop();
  };

  await fromTheStart();
  await fromTheStart();
  above[0] = { ...above[0]!, body: 'El mismo número con otro texto' };
  await fromTheStart();
  assert.deepEqual(lowered(), [['Esto no lo mandó esta sala', false], ['Y esto sigue', false]]);
});

test('un rechazo sin código no pasa por una entrega repetida, aunque traiga las mismas frases', async (t) => {
  const { rooms, bridge, lowered, saved } = setUpLowering(t, [{ seq: 5, voice: 'Otra-sala', own: true, body: 'Algo', direct: true }]);
  const refused = 'Ese client_id ya se usó con otro mensaje. Eso no es algo que esta sala haya mandado a la mesa y esté esperando volver.';
  t.mock.method(rooms, 'postMessage', () => {
    throw relayed(409, refused);
  });

  const running = bridge();
  running.start();
  await until(() => running.problem?.code === 'metasala_lower_waiting');
  running.stop();
  assert.deepEqual(running.problem, { message: `Lo que baja está esperando: ${refused}`, code: 'metasala_lower_waiting', values: { reason: { message: refused } } });
  assert.deepEqual([lowered(), saved.filter((cursor) => cursor >= 5)], [[], []]);
});

test('lo que frena a lo que baja se informa con el código de la sala, y al destrabarse baja', async (t) => {
  const { rooms, room, link, bridge, lowered } = setUpLowering(t, [{ seq: 5, voice: 'Otra-sala', own: false, body: 'Hola', direct: true }]);
  const running = bridge();
  onEnd(t, () => running.stop());
  assert.deepEqual(running.problem, { message: 'Conectando…', code: 'metasala_connecting' });
  const waiting = async (code: string, message: string) => {
    const full = `Lo que baja está esperando: ${message}`;
    await until(() => running.problem?.message === full);
    assert.deepEqual(running.problem, { message: full, code: 'metasala_lower_waiting', values: { reason: { message, code } } });
  };

  rooms.setPaused(room.id, true);
  running.start();
  await waiting('post_paused', 'La sala está en pausa: no se publicó. Podés seguir leyendo.');
  rooms.setMuted(room.id, link.id, true);
  rooms.setPaused(room.id, false);
  await waiting('post_muted', 'Estás en silencio en esta sala: no se publicó. Podés seguir leyendo.');
  rooms.stop(room.id);
  rooms.setMuted(room.id, link.id, false);
  await waiting('post_stopped', 'La sala está detenida hasta que escriba la persona: no se publicó. Podés seguir leyendo.');
  assert.deepEqual(lowered(), []);

  rooms.postMessage({ roomId: room.id, author: 'human', body: 'Sigan' });
  await until(() => running.problem === null);
  assert.deepEqual(lowered(), [['Hola', false]]);
});

test('lo que responde la PC de la mesa se mide antes de usarlo', async (t) => {
  let handler: RequestListener = (_request, response) => response.end();
  const hits: string[] = [];
  const listen = async (name: string, each: RequestListener) => {
    const server = createServer((request, response) => {
      hits.push(name);
      each(request, response);
    }).listen(0, '127.0.0.1');
    onEnd(t, () => server.close());
    await once(server, 'listening');
    return `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
  };
  const inside = await listen('adentro', (_request, response) => response.end('{}'));
  const url = await listen('afuera', (request, response) => handler(request, response));
  const tool = (value: unknown): RequestListener => (_request, response) =>
    response.setHeader('Content-Type', 'application/json').end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } }));
  const up = new RemoteUp(url, 'sala', 'salas_remoto_x');
  const read = (since = 0) => up.read(since, new AbortController().signal);
  const unreadable = { statusCode: 502, code: 'metasala_unreadable', message: 'La mesa respondió algo que esta versión de Salas no entiende.' };

  handler = tool({ events: [{ seq: 3, type: 'join', from: { name: 'Ana' } }, { seq: 4, type: 'message', from: { name: '<b>Sala</b> de Ana' }, body: 'x'.repeat(MAX_MESSAGE_CHARS + 500) }], next_cursor: 4 });
  const page = await read();
  assert.deepEqual([page.messages.length, page.next, page.messages[0]!.voice], [1, 4, 'bSalabdeAna']);
  assert.equal(page.messages[0]!.body.length <= MAX_MESSAGE_CHARS, true);

  for (const broken of [{ events: 'muchos' }, { events: [{ seq: 'uno', type: 'message' }] }, { events: [{ seq: 2, type: 'message' }, { seq: 2, type: 'message' }] }, { events: [{ seq: 9, type: 'message', body: 7 }] }, null]) {
    handler = tool(broken);
    await assert.rejects(read(), unreadable, JSON.stringify(broken));
  }
  handler = tool({ events: [{ seq: 1, type: 'message' }] });
  await assert.rejects(read(5), unreadable);
  handler = (_request, response) => response.end('esto no es JSON');
  await assert.rejects(read(), unreadable);
  handler = (_request, response) => response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'ni esto' }] } }));
  await assert.rejects(read(), unreadable);
  handler = (_request, response) => response.end('x'.repeat(3_000_000));
  await assert.rejects(read(), { statusCode: 502, code: 'metasala_too_much_data', message: 'La mesa respondió con más datos de los que se aceptan.' });

  hits.length = 0;
  handler = (_request, response) => response.writeHead(307, { Location: inside }).end();
  await assert.rejects(read(), { statusCode: 502, ...UNREACHABLE });
  assert.deepEqual(hits, ['afuera']);
});

test('cada respuesta fallida de la PC de la mesa llega con su código, y lo que ella explica, como vino', async (t) => {
  let handler: RequestListener = (_request, response) => response.end();
  const server = createServer((request, response) => handler(request, response)).listen(0, '127.0.0.1');
  onEnd(t, () => server.close());
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
  const answer = (result: object): RequestListener => (_request, response) =>
    response.setHeader('Content-Type', 'application/json').end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  const tool = (value: unknown) => answer({ content: [{ type: 'text', text: JSON.stringify(value) }] });
  const refusing = (text: string) => answer({ content: [{ type: 'text', text }], isError: true });
  const status = (code: number): RequestListener => (_request, response) => response.writeHead(code).end();
  const signal = () => new AbortController().signal;
  const up = new RemoteUp(url, 'sala', 'salas_remoto_x');
  const read = () => up.read(0, signal());

  handler = status(401);
  await assert.rejects(read(), { statusCode: 502, ...EXPIRED });
  handler = status(429);
  await assert.rejects(read(), { statusCode: 502, code: 'metasala_busy', message: 'La mesa está recibiendo demasiados pedidos. Reintentando.' });
  handler = status(500);
  await assert.rejects(read(), { statusCode: 502, code: 'metasala_answered_status', message: 'La mesa respondió 500.', values: { status: 500 } });
  handler = refusing('x'.repeat(400));
  await assert.rejects(read(), { statusCode: 502, code: undefined, values: undefined, message: 'x'.repeat(300) });
  handler = refusing(`${'x'.repeat(299)}🐝 y sigue`);
  await assert.rejects(read(), { statusCode: 502, code: undefined, values: undefined, message: 'x'.repeat(299) });
  handler = refusing('');
  await assert.rejects(read(), { statusCode: 502, code: 'metasala_refused', message: 'La mesa rechazó el pedido.' });

  const otherVersion = { statusCode: 502, code: 'metasala_other_version', message: 'La PC que guarda la mesa tiene otra versión de Salas. Las dos tienen que tener la misma.' };
  handler = tool({ cursor: 3, protocol: MESA_PROTOCOL + 1, voice: { id: 'una-voz' } });
  await assert.rejects(up.join(signal()), otherVersion);
  handler = tool({ cursor: 3, voice: { id: 'una-voz' } });
  await assert.rejects(up.join(signal()), otherVersion);
  handler = tool({ cursor: 3, protocol: MESA_PROTOCOL });
  await assert.rejects(up.join(signal()), { statusCode: 502, ...OTHER_IDENTITY });
  handler = tool({ cursor: 3, protocol: MESA_PROTOCOL, voice: { id: 'una-voz' } });
  assert.equal(await up.join(signal()), 3);
  await assert.rejects(new RemoteUp(url, 'sala', 'salas_remoto_x', 'otra-voz').join(signal()), { statusCode: 502, ...OTHER_IDENTITY });
  assert.equal(await new RemoteUp(url, 'sala', 'salas_remoto_x', 'una-voz').join(signal()), 3);
});

const unpack = (code: string): Json => JSON.parse(Buffer.from(code.slice('mesa-'.length), 'base64url').toString('utf8'));
const pack = (fields: Json): string => `mesa-${Buffer.from(JSON.stringify(fields)).toString('base64url')}`;

test('quien creó la mesa quita a una sala, y volver a invitarla la sienta de nuevo', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  const join = (sent: string) => ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code: sent });
  await join(code);
  await raise(nico.person, ofNico.id, 'Uno');
  await until(() => ana.lowered(ofAna.id).length === 1);
  const [voice] = (await statusOf(nico.person, ofNico.id))!.voices;

  const removed = await nico.person('DELETE', `rooms/${ofNico.id}/metasala/voices/${voice!.id}`);
  assert.deepEqual([removed.http, removed.status.voices], [200, []]);
  await expired(ana.person, ofAna.id);
  await raise(nico.person, ofNico.id, 'Dos, sin Ana');
  await until(() => nico.lowered(ofNico.id).length === 2);
  assert.equal(ana.lowered(ofAna.id).length, 1);
  assert.deepEqual(refusedJoin(await join(code)), joinFailed(EXPIRED));
  assert.deepEqual(rejection(await ana.person('DELETE', `rooms/${ofAna.id}/metasala/voices/${voice!.id}`)), HOST_ONLY);
  assert.deepEqual(rejection(await nico.person('DELETE', `rooms/${ofNico.id}/metasala/voices/no-existe`)), VOICE_MISSING);

  const again = await nico.person('POST', `rooms/${ofNico.id}/metasala/invitations`, { name: 'Sala de Ana' });
  assert.deepEqual([again.message, again.name], [undefined, 'Sala-de-Ana-2']);
  assert.deepEqual(rejection(await join(again.code)), CODE_OTHER_VOICE);
  await ana.person('DELETE', `rooms/${ofAna.id}/metasala`);
  assert.equal((await join(again.code)).http, 200);
  await until(() => ana.lowered(ofAna.id).length === 3);
  assert.deepEqual((await statusOf(nico.person, ofNico.id))!.voices.map(({ name, joined }) => [name, joined]), [['Sala-de-Ana-2', true]]);
});

test('si quien creó la mesa sale, sus códigos dejan de valer aunque la PC siga con otra mesa', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  const other = await newRoom(nico.person, 'Otra de Nico');
  await nico.person('POST', `rooms/${other.id}/metasala`);
  await ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code });
  await eventually(async () => (await statusOf(ana.person, ofAna.id))?.connected === true);
  const { u, r, t: token } = unpack(code);
  assert.equal(await asAgent(u, token, 'room_join', { room: r }), 200);

  assert.equal((await nico.person('DELETE', `rooms/${ofNico.id}/metasala`)).http, 200);
  assert.equal((await statusOf(nico.person, other.id))!.outlet!.ready, true);
  assert.equal(await asAgent(u, token, 'room_join', { room: r }), 401);
  await expired(ana.person, ofAna.id);
  assert.equal(nico.rooms.find(ofNico.id).participants.some(({ convenes }) => convenes), false);
});

test('al salir, la sala le avisa a la mesa y su código deja de servir', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  const join = () => ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code });
  await join();
  await eventually(async () => (await statusOf(nico.person, ofNico.id))!.voices[0]?.joined === true);

  assert.equal((await ana.person('DELETE', `rooms/${ofAna.id}/metasala`)).http, 200);
  await eventually(async () => (await statusOf(nico.person, ofNico.id))!.voices.length === 0);
  assert.deepEqual(refusedJoin(await join()), joinFailed(EXPIRED));
  assert.equal(await statusOf(ana.person, ofAna.id), null);
});

test('si no se puede entrar a la mesa, el rechazo dice por qué, con código salvo lo que explica la otra PC o un corte a mitad de la respuesta', async (t) => {
  const ana = await pc(t);
  const ofAna = await newRoom(ana.person, 'Sala de Ana');
  let answer: RequestListener = (request) => void request.socket.destroy();
  const server = createServer((request, response) => answer(request, response)).listen(0, '127.0.0.1');
  onEnd(t, () => server.close());
  await once(server, 'listening');
  const code = pack({ v: MESA_PROTOCOL, u: `http://127.0.0.1:${(server.address() as { port: number }).port}`, r: 'la-mesa', t: 'x', a: 'una-voz' });
  const join = () => ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code });

  assert.deepEqual(refusedJoin(await join()), [
    409,
    'metasala_join_unreachable',
    `No se pudo entrar a la mesa. ${UNREACHABLE.message} Si el código es de recién, probá de nuevo en un minuto.`,
    { reason: UNREACHABLE },
  ]);
  const refusing = (text: string): RequestListener => (_request, response) =>
    response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], isError: true } }));
  const said = 'Esa sala no recibe a nadie más.';
  answer = refusing(said);
  assert.deepEqual(refusedJoin(await join()), joinFailed({ message: said }));
  // La pista va por el código: las mismas palabras, dichas por la otra PC, no la llevan.
  answer = refusing(UNREACHABLE.message);
  assert.deepEqual(refusedJoin(await join()), joinFailed({ message: UNREACHABLE.message }));

  // El cierre ordenado, con el pedido ya leído, asegura que llegue el comienzo de la respuesta antes que el corte.
  answer = (request, response) => void request.resume().once('end', () => response.write('{"jsonrpc"', () => response.socket!.end()));
  const cut = await join();
  const { message: technical } = (cut.values as { reason: { message: string } }).reason;
  assert.ok(technical.length > 0);
  assert.deepEqual(refusedJoin(cut), joinFailed({ message: technical }));
  assert.equal(await statusOf(ana.person, ofAna.id), null);
});

test('el problema de la salida a internet llega con su código al estado de la mesa y a quien quiere invitar', async (t) => {
  const failed = { message: 'No se pudo abrir la salida a internet: spawn EACCES', code: 'metasala_outlet_failed', values: { detail: 'spawn EACCES' } };
  const closed = (): Outlet => ({ state: { url: null, problem: refusal(409, 'metasala_outlet_failed', { detail: 'spawn EACCES' }) }, start() {}, stop() {} });
  const nico = await pc(t, undefined, undefined, closed);
  const ofNico = await newRoom(nico.person, 'Sala de Nico');
  assert.equal((await nico.person('POST', `rooms/${ofNico.id}/metasala`)).http, 200);
  await eventually(async () => (await statusOf(nico.person, ofNico.id))?.outlet?.problem !== null);
  assert.deepEqual((await statusOf(nico.person, ofNico.id))!.outlet, { ready: false, problem: failed });
  assert.deepEqual(await nico.person('POST', `rooms/${ofNico.id}/metasala/invitations`, { name: 'Sala de Ana' }), { http: 409, ...failed });

  const noDoor = { message: 'No se pudo abrir la entrada para otras salas: sin túnel', code: 'metasala_door_failed', values: { detail: 'sin túnel' } };
  const beto = await pc(t, undefined, undefined, () => {
    throw new Error('sin túnel');
  });
  const ofBeto = await newRoom(beto.person, 'Sala de Beto');
  assert.equal((await beto.person('POST', `rooms/${ofBeto.id}/metasala`)).http, 200);
  await eventually(async () => (await statusOf(beto.person, ofBeto.id))?.outlet?.problem !== null);
  assert.deepEqual((await statusOf(beto.person, ofBeto.id))!.outlet, { ready: false, problem: noDoor });
});

test('un código de otra versión, de otra sala de la mesa o con otra identidad no se acepta', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  const join = (sent: string, roomId = ofAna.id) => ana.person('POST', `rooms/${roomId}/metasala/join`, { code: sent });
  const { v, a, ...old } = unpack(code);
  assert.deepEqual([v, typeof a], [1, 'string']);

  assert.deepEqual(rejection(await join(pack(old))), CODE_VERSION);
  assert.deepEqual(rejection(await join(pack({ ...old, a, v: 2 }))), CODE_VERSION);
  const loose = await newRoom(ana.person, 'Suelta');
  assert.deepEqual(refusedJoin(await join(pack({ ...old, v, a: 'otra-voz' }), loose.id)), joinFailed(OTHER_IDENTITY));
  assert.equal(await statusOf(ana.person, loose.id), null);

  assert.equal((await join(code)).http, 200);
  const beto = await nico.person('POST', `rooms/${ofNico.id}/metasala/invitations`, { name: 'Sala de Beto' });
  assert.deepEqual(rejection(await join(beto.code)), CODE_OTHER_VOICE);
  await raise(ana.person, ofAna.id, 'Sigo siendo Ana');
  await until(() => nico.lowered(ofNico.id).length === 1);
  assert.deepEqual(nico.texts(nico.lowered(ofNico.id)), ['Sala-de-Ana: Sigo siendo Ana']);
});

test('el saludo no acepta a una PC con otra versión de Salas ni a una que conoce a esta sala como otra', async (t) => {
  const answer = (value: unknown): RequestListener => (_request, response) =>
    response.setHeader('Content-Type', 'application/json').end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } }));
  let handler = answer({ cursor: 0 });
  const server = createServer((request, response) => handler(request, response)).listen(0, '127.0.0.1');
  onEnd(t, () => {
    server.closeAllConnections();
    server.close();
  });
  await once(server, 'listening');
  const up = new RemoteUp(`http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`, 'sala', 'salas_remoto_x', 'voz-ana');
  const greet = () => up.join(new AbortController().signal);

  await assert.rejects(greet(), /tiene otra versión de Salas/);
  handler = answer({ cursor: 0, protocol: 2, voice: { id: 'voz-ana' } });
  await assert.rejects(greet(), /tiene otra versión de Salas/);
  handler = answer({ cursor: 0, protocol: 1 });
  await assert.rejects(greet(), /respondió como otra sala/);
  handler = answer({ cursor: 0, protocol: 1, voice: { id: 'voz-beto' } });
  await assert.rejects(greet(), /respondió como otra sala/);
  handler = answer({ cursor: 7, protocol: 1, voice: { id: 'voz-ana' } });
  assert.equal(await greet(), 7);
  handler = (_request, response) => response.writeHead(429).end();
  await assert.rejects(greet(), /demasiados pedidos/);
});

async function slowHost(t: TestContext, code: string) {
  const packed = unpack(code);
  let asked = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const server = createServer(async (_request, response) => {
    asked++;
    await held;
    response
      .setHeader('Content-Type', 'application/json')
      .end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ cursor: 0, protocol: 1, voice: { id: packed.a } }) }] } }));
  }).listen(0, '127.0.0.1');
  onEnd(t, () => {
    release();
    server.closeAllConnections();
    server.close();
  });
  await once(server, 'listening');
  return { code: pack({ ...packed, u: `http://127.0.0.1:${(server.address() as { port: number }).port}` }), asked: () => asked, release };
}

test('crear una mesa y salir mientras la sala se está uniendo a otra no la deja unida', async (t) => {
  const { ana, ofAna, code } = await twoRooms(t);
  const slow = await slowHost(t, code);
  const mesa = `rooms/${ofAna.id}/metasala`;

  const joining = ana.person('POST', `${mesa}/join`, { code: slow.code });
  await until(() => slow.asked() > 0);
  for (const [path, body] of [[`${mesa}/join`, { code }], [`rooms/${ofAna.id}/archive`]] as const) {
    assert.deepEqual(rejection(await ana.person('POST', path, body)), [409, 'metasala_joining', 'Esta sala ya se está uniendo a una mesa. Esperá a que termine.'], path);
  }
  assert.equal((await ana.person('POST', mesa)).http, 200);
  assert.equal((await ana.person('DELETE', mesa)).http, 200);
  slow.release();
  assert.deepEqual(rejection(await joining), LEFT_MEANWHILE);
  assert.equal(await statusOf(ana.person, ofAna.id), null);
  assert.equal(ana.rooms.find(ofAna.id).participants.some(({ convenes }) => convenes), false);

  const again = await slowHost(t, code);
  const joiningAgain = ana.person('POST', `${mesa}/join`, { code: again.code });
  await until(() => again.asked() > 0);
  assert.equal((await ana.person('POST', mesa)).http, 200);
  again.release();
  assert.deepEqual(rejection(await joiningAgain), ALREADY);
  assert.equal((await statusOf(ana.person, ofAna.id))!.role, 'host');
});

test('salir mientras una reconexión espera a la otra PC no vuelve a unir la sala', async (t) => {
  const { ana, ofAna, code } = await twoRooms(t);
  const join = (sent: string) => ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code: sent });
  assert.equal((await join(code)).http, 200);
  const slow = await slowHost(t, code);

  const reconnecting = join(slow.code);
  await until(() => slow.asked() > 0);
  assert.equal((await ana.person('DELETE', `rooms/${ofAna.id}/metasala`)).http, 200);
  slow.release();
  assert.deepEqual(rejection(await reconnecting), LEFT_MEANWHILE);
  assert.equal(await statusOf(ana.person, ofAna.id), null);
  assert.equal(ana.rooms.find(ofAna.id).participants.some(({ convenes }) => convenes), false);
});

test('si crear la mesa falla a mitad, la sala no queda con un vínculo suelto', async (t) => {
  const local = openRooms(tempDir(t));
  const metasalas = new Metasalas({ ...local, outlet: sameMachine(1) });
  onEnd(t, async () => {
    await metasalas.close();
    local.db.close();
  });
  const room = local.rooms.create('Sala');
  const create = local.rooms.create.bind(local.rooms);
  local.rooms.create = () => {
    throw new Error('disco lleno');
  };
  assert.throws(() => metasalas.create(room.id), /disco lleno/);
  local.rooms.create = create;
  assert.equal(local.rooms.find(room.id).participants.some(({ convenes }) => convenes), false);
  assert.equal(metasalas.status(room.id), null);
  assert.equal(metasalas.create(room.id).role, 'host');
});

test('cerrar y volver a abrir la entrada enseguida no deja un túnel sin dueño', async (t) => {
  const local = openRooms(tempDir(t));
  const tunnels: { started: boolean; stopped: boolean }[] = [];
  const slowToStop = (publicPort: number): Outlet => {
    const record = { started: false, stopped: false };
    tunnels.push(record);
    return {
      state: { url: `http://127.0.0.1:${publicPort}`, problem: null },
      start: () => void (record.started = true),
      stop: async () => {
        await sleep(150);
        record.stopped = true;
      },
    };
  };
  const door = new Door({ remote: local, tunnel: slowToStop, isVoice: () => false });
  onEnd(t, async () => {
    await door.stop();
    local.db.close();
  });
  door.start();
  await until(() => door.state.url !== null);

  const closing = door.stop();
  await sleep(20);
  door.start();
  await closing;
  await until(() => tunnels.length === 2 && door.state.url !== null);
  assert.deepEqual(tunnels, [{ started: true, stopped: true }, { started: true, stopped: false }]);
  await door.stop();
  assert.deepEqual(tunnels.map(({ stopped }) => stopped), [true, true]);
  assert.equal(door.state.url, null);

  door.start();
  void door.stop();
  door.start();
  await until(() => door.state.url !== null);
  assert.equal(tunnels.length, 3);
});

test('una entrada con tope atiende hasta ahí, y quien no trae credencial no le gasta el cupo a nadie', async (t) => {
  const local = openRooms(tempDir(t));
  const port = await freePort();
  const app = createRemoteApp({ ...local, allowedHosts: [`127.0.0.1:${port}`], limits: { perMinute: 3, atOnce: 64 }, bodyLimit: 2000 });
  onEnd(t, async () => {
    await app.close();
    local.db.close();
  });
  await app.listen({ host: '127.0.0.1', port });
  const url = `http://127.0.0.1:${port}`;
  const room = local.rooms.create('Común');
  const { token } = local.agents.createGuest('Ana', room.id);

  const invalid = [401, null, { message: 'Token no válido.', code: 'token_invalid' }];
  const busy = [429, '10', { message: 'La entrada está recibiendo demasiados pedidos. Probá de nuevo en un rato.', code: 'entrance_busy' }];
  for (let attempt = 0; attempt < 5; attempt++) assert.deepEqual(await turnedAway(url, 'salas_remoto_inventado'), invalid);
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.deepEqual(await turnedAway(url, token, '/no-existe'), [404, null, { message: 'No existe.', code: 'entrance_not_found' }]);
  }
  assert.equal(await asAgent(url, token, 'send', { room: room.id, body: 'x'.repeat(5000), client_id: 'largo' }), 413);
  assert.deepEqual([await asAgent(url, token, 'rooms_list'), await asAgent(url, token, 'rooms_list')], [200, 200]);
  assert.deepEqual(await turnedAway(url, token), busy);
  assert.deepEqual(await turnedAway(url, 'salas_remoto_inventado'), invalid);

  const narrowPort = await freePort();
  const narrow = createRemoteApp({ ...local, allowedHosts: [`127.0.0.1:${narrowPort}`], limits: { perMinute: 100, atOnce: 1 } });
  onEnd(t, () => narrow.close());
  await narrow.listen({ host: '127.0.0.1', port: narrowPort });
  const one = `http://127.0.0.1:${narrowPort}`;
  assert.equal(await asAgent(one, token, 'room_join', { room: room.id }), 200);
  const waiting = asAgent(one, token, 'wait', { room: room.id, timeout: 1 });
  await sleep(200);
  assert.deepEqual(await turnedAway(one, token), busy);
  assert.equal(await waiting, 200);
  assert.equal(await asAgent(one, token, 'rooms_list'), 200);
});

test('con la app en su ventana, lo que sale hacia otras salas no se acepta desde otro programa', async (t) => {
  const port = await freePort();
  const server = await startServer({ dataDir: tempDir(t), port, tunnel: sameMachine, windowKey: 'clave-de-la-ventana', offeredLanguages: ['es'] });
  onEnd(t, () => server.close());
  const origin = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body: Json | undefined, fromWindow: boolean): Promise<Json> => {
    const response = await fetch(`${origin}/api/${path}`, {
      method,
      headers: { Origin: origin, ...(body && { 'Content-Type': 'application/json' }), ...(fromWindow && { [WINDOW_HEADER]: 'clave-de-la-ventana' }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { http: response.status, ...((await response.json()) as Json) };
  };
  const room = await call('POST', 'rooms', { name: 'Sala' }, false);
  const mesa = `rooms/${room.id}/metasala`;
  const refused = (answer: Json) => assert.deepEqual([answer.http, answer.message, answer.code], [403, 'Eso se hace desde la ventana de Salas.', 'window_only']);

  refused(await call('POST', mesa, undefined, false));
  assert.equal((await call('POST', mesa, undefined, true)).status.role, 'host');
  await eventually(async () => (await call('GET', mesa, undefined, false)).status.outlet.ready === true);
  refused(await call('POST', `${mesa}/invitations`, { name: 'Ana' }, false));
  const invited = await call('POST', `${mesa}/invitations`, { name: 'Ana' }, true);
  assert.equal(invited.name, 'Ana');
  refused(await call('POST', `${mesa}/join`, { code: invited.code }, false));
  refused(await call('DELETE', `${mesa}/voices/x`, undefined, false));
  refused(await call('POST', `rooms/${room.id}/raises`, { body: 'Hola', clientId: 'uno' }, false));
  assert.equal((await call('POST', `rooms/${room.id}/raises`, { body: 'Hola', clientId: 'uno' }, true)).http, 201);
  refused(await call('DELETE', `rooms/${room.id}/raises/1`, undefined, false));
  refused(await call('PUT', `rooms/${room.id}/spokesperson`, { agentId: null }, false));
  assert.equal((await call('PUT', `rooms/${room.id}/spokesperson`, { agentId: null }, true)).http, 200);
  const link = server.rooms.find(room.id).participants.find(({ convenes }) => convenes)!;
  refused(await call('DELETE', `rooms/${room.id}/agents/${link.id}`, undefined, false));
  refused(await call('DELETE', mesa, undefined, false));
  assert.equal((await call('DELETE', mesa, undefined, true)).http, 200);
});

test('antes de abrir el túnel cierra los que quedaron de una caída, y no abre si se lo frenó mientras tanto', async (t) => {
  const script = join(tempDir(t), 'falso.mjs');
  writeFileSync(script, `console.error('https://uno-dos-tres.trycloudflare.com'); setInterval(() => {}, 1000);`);
  const order: string[] = [];
  const options = {
    port: 4311,
    command: process.execPath,
    args: () => [script],
    published: async () => void order.push('abierto'),
    reap: async () => {
      await sleep(60);
      order.push('limpieza');
    },
  };
  const tunnel = new Tunnel(options);
  onEnd(t, () => tunnel.stop());
  tunnel.start();
  await until(() => tunnel.state.url !== null);
  assert.deepEqual(order, ['limpieza', 'abierto']);
  await tunnel.stop();
  tunnel.start();
  await until(() => tunnel.state.url !== null);
  assert.deepEqual(order, ['limpieza', 'abierto', 'abierto']);

  order.length = 0;
  const stopped = new Tunnel(options);
  stopped.start();
  await stopped.stop();
  await sleep(150);
  assert.deepEqual([order, stopped.state.url], [['limpieza'], null]);
});

test('la limpieza cierra solo el cloudflared de esta instalación', { skip: process.platform !== 'win32' }, async (t) => {
  const dir = tempDir(t);
  const copyOf = (folder: string) => {
    mkdirSync(join(dir, folder));
    const path = join(dir, folder, 'cloudflared.exe');
    copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'PING.EXE'), path);
    return path;
  };
  const [ours, foreign] = [copyOf('nuestra'), copyOf('ajena')];
  const run = (path: string) => spawn(path, ['-n', '60', '127.0.0.1'], { stdio: 'ignore', windowsHide: true });
  const [left, theirs] = [run(ours), run(foreign)];
  onEnd(t, () => void [left, theirs].forEach((child) => child.kill()));
  await Promise.all([once(left, 'spawn'), once(theirs, 'spawn')]);

  await stopLeftovers(ours);
  await until(() => left.exitCode !== null || left.signalCode !== null);
  assert.deepEqual([theirs.exitCode, theirs.signalCode], [null, null]);
  theirs.kill();
  await once(theirs, 'exit');
});

test('sin un saludo aceptado, lo que la sala mandó a subir no sale', async (t) => {
  const local = openRooms(tempDir(t));
  onEnd(t, () => local.db.close());
  const room = local.rooms.create('Abajo');
  const link = local.agents.createGuest('Mesa', room.id, true);
  local.rooms.join(room.id, link.id);
  local.rooms.raise(room.id, { body: 'Esto espera al saludo', clientId: 'uno' });
  let accepted = false;
  const refused = 'La PC que guarda la mesa tiene otra versión de Salas.';
  const sent: string[] = [];
  const up: Up = {
    join: async () => {
      if (!accepted) throw new Error(refused);
      return 0;
    },
    read: async () => ({ messages: [], next: 0, more: false }),
    send: async ({ body }) => void sent.push(body),
    changed: (signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true })),
    close() {},
  };
  const bridge = new Bridge({ rooms: local.rooms, roomId: room.id, linkId: link.id, up, cursors: { lowered: 0, raised: 0 }, caughtUp: true, save: () => {}, onGone: () => {}, retryMs: 10 });
  onEnd(t, () => bridge.stop());
  bridge.start();
  await until(() => bridge.problem?.message === refused);
  assert.deepEqual(bridge.problem, { message: refused });
  await sleep(100);
  assert.deepEqual(sent, []);

  accepted = true;
  await until(() => sent.length === 1);
  assert.deepEqual([sent, bridge.problem], [['Esto espera al saludo'], null]);
});

test('quitar al participante «Mesa» de la sala cierra la mesa igual que salir', async (t) => {
  const { nico, ana, ofNico, ofAna, code } = await twoRooms(t);
  const other = await newRoom(nico.person, 'Otra de Nico');
  await nico.person('POST', `rooms/${other.id}/metasala`);
  await ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code });
  await eventually(async () => (await statusOf(nico.person, ofNico.id))!.voices[0]?.joined === true);
  const { u, r, t: token, a } = unpack(code);
  const linkOf = (pc: typeof nico, roomId: string) => pc.rooms.find(roomId).participants.find(({ convenes }) => convenes)!.id;
  assert.equal(await asAgent(nico.origin, token, 'room_join', { room: r }), 200);
  assert.match((await nico.person('DELETE', `rooms/${r}/agents/${a}`)).message, /se quitan desde «Mesa»/);

  assert.equal((await nico.person('DELETE', `rooms/${ofNico.id}/agents/${linkOf(nico, ofNico.id)}`)).http, 200);
  assert.equal(await statusOf(nico.person, ofNico.id), null);
  assert.equal(await asAgent(u, token, 'room_join', { room: r }), 401);
  assert.equal(await asAgent(nico.origin, token, 'room_join', { room: r }), 401);
  await expired(ana.person, ofAna.id);

  const again = await nico.person('POST', `rooms/${other.id}/metasala/invitations`, { name: 'Sala de Ana' });
  await ana.person('DELETE', `rooms/${ofAna.id}/metasala`);
  assert.equal((await ana.person('POST', `rooms/${ofAna.id}/metasala/join`, { code: again.code })).http, 200);
  await eventually(async () => (await statusOf(nico.person, other.id))!.voices[0]?.joined === true);
  assert.equal((await ana.person('DELETE', `rooms/${ofAna.id}/agents/${linkOf(ana, ofAna.id)}`)).http, 200);
  await eventually(async () => (await statusOf(nico.person, other.id))!.voices.length === 0);
});

test('si abrir o cerrar la entrada falla, el pedido siguiente funciona igual', async (t) => {
  const local = openRooms(tempDir(t));
  let attempts = 0;
  const flaky = (publicPort: number): Outlet => {
    if (++attempts === 1) throw new Error('sin túnel');
    return {
      state: { url: `http://127.0.0.1:${publicPort}`, problem: null },
      start() {},
      stop: async () => {
        throw new Error('no se dejó cerrar');
      },
    };
  };
  const door = new Door({ remote: local, tunnel: flaky, isVoice: () => false });
  onEnd(t, async () => {
    await door.stop();
    local.db.close();
  });
  t.mock.method(console, 'error', () => {});
  door.start();
  await until(() => door.state.problem !== null);
  assert.deepEqual([door.state.problem!.statusCode, door.state.problem!.problem], [
    409,
    { message: 'No se pudo abrir la entrada para otras salas: sin túnel', code: 'metasala_door_failed', values: { detail: 'sin túnel' } },
  ]);

  door.start();
  await until(() => door.state.url !== null);
  const url = door.state.url!;
  await door.stop();
  assert.equal(door.state.url, null);
  await assert.rejects(fetch(`${url}/mcp`));
  door.start();
  await until(() => door.state.url !== null);
});
