import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import type { RequestError } from '../src/server/errors.ts';
import { requireGitFolder } from '../src/server/git.ts';
import { WINDOW_HEADER } from '../src/shared/network.ts';
import type { Room } from '../src/shared/types.ts';
import { plain, tempDir, until } from './helpers.ts';
import { setUp as setUpRoom, type Json } from './moderator-setup.ts';

type Sent = { status: number; body: Json };

const WINDOW = 'ventana-de-prueba';
const run = promisify(execFile);

const PATH_NOT_ABSOLUTE = { message: 'Escribí la ruta completa de la carpeta.', code: 'repo_path_not_absolute' };
const FOLDER_NOT_FOUND = { message: 'No encontré esa carpeta.', code: 'repo_folder_not_found' };
const FOLDER_NOT_TRUSTED = { message: 'Git no confía en esa carpeta porque es de otro usuario de Windows.', code: 'repo_folder_not_trusted' };
const FOLDER_NOT_GIT = { message: 'Esa carpeta no es un repo de Git.', code: 'repo_folder_not_git' };
const CHANGES_PENDING = { message: 'Primero aplicá o descartá los cambios pendientes.', code: 'changes_pending' };
const REPO_NOT_SET = { message: 'Primero asociá un repo.', code: 'repo_not_set' };
const EDITOR_NOT_AGENT = { message: 'Solo puede editar un agente de esta sala.', code: 'editor_not_agent' };
const EDITOR_IS_GUEST = { message: 'Un invitado de otra sala no puede editar el repo.', code: 'editor_is_guest' };
const READER_IS_GUEST = { message: 'Un invitado de otra sala no lee el repo.', code: 'reader_is_guest' };
const READER_IS_LAUNCHED = { message: 'Los agentes que lanza la app ya pueden leer el repo.', code: 'reader_is_launched' };
const READER_IS_EDITOR = { message: 'Está editando el repo. Primero elegí a otro editor.', code: 'reader_is_editor' };
const SPOKESPERSON_NOT_AGENT = { message: 'El vocero tiene que ser un agente de esta sala.', code: 'spokesperson_not_agent' };
const BLIND = { message: 'Primero tiene que terminar la ronda a ciegas.', code: 'blind_round_running' };
const NOT_IN_ROOM = { message: 'Ese agente no está en la sala.', code: 'agent_not_in_room' };
const NOT_IN_METASALA = { message: 'Esta sala no pertenece a una mesa.', code: 'not_in_metasala' };
const WINDOW_ONLY = { message: 'Eso se hace desde la ventana de Salas.', code: 'window_only' };

async function setUp(t: TestContext) {
  const started = await setUpRoom(t, WINDOW);
  const { app, host, origin, agents, rooms, room, db, adapter, addAgent, say, events, ended } = started;
  const base = realpathSync.native(tempDir(t));
  const folder = (name: string) => {
    const path = join(base, name);
    mkdirSync(path);
    return path;
  };
  const repo = (name: string) => {
    const path = folder(name);
    execFileSync('git', ['init', '-q', path]);
    return path;
  };

  const request = async (method: 'PUT' | 'PATCH', path: string, payload: object, { roomId = room.id, fromWindow = true } = {}): Promise<Sent> => {
    const headers = { host, origin, ...(fromWindow && { [WINDOW_HEADER]: WINDOW }) };
    const response = await app.inject({ method, url: `/api/rooms/${roomId}/${path}`, headers, payload });
    return { status: response.statusCode, body: response.json() as Json };
  };
  const state = () =>
    plain({
      room: rooms.find(room.id),
      told: rooms.eventsSince(room.id, 0).map(({ type, body }) => [type, body]),
      seats: db.prepare('SELECT * FROM room_agents WHERE room_id = ? ORDER BY agent_id').all(room.id),
    });
  const refused = async (attempt: () => Promise<Sent>, status: number, problem: Json) => {
    const before = state();
    assert.deepEqual(await attempt(), { status, body: problem });
    assert.deepEqual(state(), before);
  };
  const ignored = async (attempt: () => Promise<Sent>) => {
    const before = state();
    assert.equal((await attempt()).status, 200);
    assert.deepEqual(state(), before);
  };
  const done = async <Value>(attempt: () => Promise<Sent>, told: string, saved: (room: Room) => Value, value: Value) => {
    const before = rooms.eventsSince(room.id, 0).length;
    const answer = await attempt();
    const now = rooms.find(room.id);
    assert.deepEqual(answer, { status: 200, body: plain(now) });
    assert.deepEqual(rooms.eventsSince(room.id, 0).slice(before).map(({ body }) => body), [told]);
    assert.deepEqual(saved(now), value);
  };

  const external = (name: string) => {
    const { token } = agents.create(name);
    const id = agents.idByToken(token)!;
    rooms.join(room.id, id);
    const call = async (tool: string, args: Json): Promise<Json> => {
      const response = await fetch(`${origin}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: { room: room.id, key: token, ...args } } }),
      });
      const text = await response.text();
      const { content, isError } = JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text).result;
      assert.ok(!isError, content[0].text);
      return JSON.parse(content[0].text);
    };
    return { id, call };
  };
  const guest = (name: string, convenes = false) => {
    const { id } = agents.createGuest(name, room.id, convenes);
    rooms.join(room.id, id);
    return id;
  };

  const launched = addAgent('Caro');
  addAgent('Codi');
  // Uno de los dos falla: la ronda queda abierta sin ningún turno en curso.
  const openBlindRound = async () => {
    adapter.scripts.push(async (turn) => void (await turn.say('respuesta')), async () => ({ ok: false, error: 'sin conexión', exitCode: 1 }));
    const turns = events('turn_end').length;
    rooms.postMessage({ roomId: room.id, author: 'human', body: 'opinen', clientId: 'ronda', blind: true });
    await ended(turns + 2);
    await until(() => rooms.find(room.id).turn === null);
    assert.deepEqual(Object.values(rooms.find(room.id).blind ?? {}).sort(), ['answered', 'failed']);
  };
  const leavePending = async ({ id, call }: ReturnType<typeof external>) => {
    assert.equal((await request('PUT', 'repo/editor', { agentId: id })).status, 200);
    say(`@${rooms.find(room.id).participants.find((agent) => agent.id === id)!.name} editá`);
    await call('repo_create', { path: 'nuevo.txt', content: 'x\n', reason: 'prueba' });
    assert.equal(rooms.find(room.id).pendingChanges, 1);
  };
  const holdTurn = async (name: string) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    adapter.scripts.push(async (turn) => {
      await held;
      await turn.say('listo');
    });
    const turns = events('turn_end').length;
    say(`@${name} esperá`);
    await until(() => rooms.find(room.id).turn !== null);
    return async () => {
      release();
      await ended(turns + 1);
      assert.deepEqual(rooms.eventsSince(room.id, 0).slice(-2).map(({ type, body }) => [type, body]), [['message', 'listo'], ['turn_end', null]]);
    };
  };
  return { ...started, base, folder, repo, request, refused, ignored, done, external, guest, launched, openBlindRound, leavePending, holdTurn };
}

test('cada rechazo al asociar una carpeta llega con su código, y gana el que se mira primero', async (t) => {
  const { base, folder, repo, request, refused, ignored, done, external, openBlindRound, leavePending, holdTurn, rooms, moderator } = await setUp(t);
  const root = repo('repo');
  const other = repo('otro');
  const loose = folder('suelta');
  const file = join(base, 'archivo.txt');
  writeFileSync(file, 'x');
  const use = (path: string | null, options?: { roomId: string }) => () => request('PUT', 'repo', { path }, options);

  await ignored(use(null));
  await refused(use('repo'), 400, PATH_NOT_ABSOLUTE);
  await refused(use('no-existe'), 400, PATH_NOT_ABSOLUTE);
  await refused(use(join(base, 'no-existe')), 400, FOLDER_NOT_FOUND);
  await refused(use(file), 400, FOLDER_NOT_FOUND);
  await refused(use(loose), 400, FOLDER_NOT_GIT);

  await done(use(`  "${root}" `), `Los agentes pueden leer el repo ${root}. A los que se conectaron por su cuenta les podés quitar la lectura.`, (room) => room.repo, root);
  await ignored(use(root));

  await leavePending(external('Ana'));
  await ignored(use(root));
  await refused(use(other), 409, CHANGES_PENDING);
  await refused(use(null), 409, CHANGES_PENDING);
  await refused(use('repo'), 400, PATH_NOT_ABSOLUTE);
  await refused(use(loose), 400, FOLDER_NOT_GIT);

  const finish = await holdTurn('Caro');
  await ignored(use(root));
  await refused(use(other), 409, CHANGES_PENDING);
  await refused(use(null), 409, CHANGES_PENDING);
  await finish();

  await openBlindRound();
  await ignored(use(root));
  await refused(use(other), 409, BLIND);
  await refused(use(null), 409, BLIND);
  await refused(use(join(base, 'no-existe')), 400, FOLDER_NOT_FOUND);

  // La carpeta se mira antes de comparar con el repo de la sala: si ya no está, se rechaza aunque sea la misma.
  const second = rooms.create('Otra');
  const gone = repo('se-va');
  moderator.setRepo(second.id, gone);
  rmSync(gone, { recursive: true, force: true });
  assert.deepEqual(await use(gone, { roomId: second.id })(), { status: 400, body: FOLDER_NOT_FOUND });
  assert.equal(rooms.find(second.id).repo, gone);
});

test('una carpeta de la que Git desconfía, porque es de otro usuario, se rechaza con su código', async (t) => {
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  execFileSync('git', ['init', '-q', root]);
  const unset = join(tempDir(t), 'sin-configurar');
  writeFileSync(unset, '');
  // Salas le saca a Git las variables GIT_*, y sin otro usuario de Windows no hay una carpeta ajena de verdad: acá pregunta un Git al que sí le llega la que lo hace desconfiar.
  const distrustful = async (folder: string, args: string[]) => {
    const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: unset, GIT_TEST_ASSUME_DIFFERENT_OWNER: '1' };
    return (await run('git', ['-C', folder, ...args], { env })).stdout;
  };

  assert.equal(await requireGitFolder(root), root);
  await assert.rejects(requireGitFolder(root, distrustful), (error: RequestError) => {
    assert.deepEqual([error.statusCode, error.problem], [400, FOLDER_NOT_TRUSTED]);
    return true;
  });
});

test('cada rechazo al elegir quién edita el repo llega con su código, y gana el que se mira primero', async (t) => {
  const { repo, request, refused, ignored, done, external, guest, launched, openBlindRound, moderator, room } = await setUp(t);
  const ana = external('Ana');
  const visitor = guest('Inés');
  const edits = (agentId: string | null) => () => request('PUT', 'repo/editor', { agentId });

  await ignored(edits(null));
  for (const id of ['nadie', 'human']) await refused(edits(id), 400, EDITOR_NOT_AGENT);
  for (const id of [ana.id, visitor, launched]) await refused(edits(id), 409, REPO_NOT_SET);

  moderator.setRepo(room.id, repo('repo'));
  for (const id of ['nadie', 'human']) await refused(edits(id), 400, EDITOR_NOT_AGENT);
  await refused(edits(visitor), 400, EDITOR_IS_GUEST);
  const editor = (room: Room) => room.editor;
  await done(edits(ana.id), 'Ana puede editar una copia del repo. Nada llega a tu carpeta hasta que lo apliques.', editor, ana.id);
  await ignored(edits(ana.id));
  await done(edits(launched), 'Caro puede editar una copia del repo. Nada llega a tu carpeta hasta que lo apliques.', editor, launched);
  await done(edits(null), 'Ningún agente puede editar el repo: quedó en solo lectura.', editor, null);
  await done(edits(ana.id), 'Ana puede editar una copia del repo. Nada llega a tu carpeta hasta que lo apliques.', editor, ana.id);

  await openBlindRound();
  await ignored(edits(ana.id));
  for (const id of [null, 'nadie', visitor, launched]) await refused(edits(id), 409, BLIND);
});

test('con una ronda a ciegas abierta y sin repo, elegir editor se rechaza por la ronda, y ni dejar todo como está ni la lectura la miran', async (t) => {
  const { request, refused, ignored, external, guest, launched, openBlindRound } = await setUp(t);
  const ana = external('Ana');
  const visitor = guest('Inés');
  const edits = (agentId: string | null) => () => request('PUT', 'repo/editor', { agentId });

  await openBlindRound();
  await ignored(edits(null));
  for (const id of ['nadie', 'human', visitor, launched, ana.id]) await refused(edits(id), 409, BLIND);
  await ignored(() => request('PUT', 'repo', { path: null }));
  for (const allowed of [true, false]) await refused(() => request('PATCH', `agents/${ana.id}`, { readsRepo: allowed }), 409, REPO_NOT_SET);
});

test('cada rechazo al dar o quitar la lectura del repo llega con su código, y gana el que se mira primero', async (t) => {
  const { repo, request, refused, ignored, done, external, guest, launched, openBlindRound, moderator, room } = await setUp(t);
  const ana = external('Ana');
  const beto = external('Beto');
  const visitor = guest('Inés');
  const reads = (agentId: string, readsRepo: boolean) => () => request('PATCH', `agents/${agentId}`, { readsRepo });
  const readsRepo = (id: string) => (room: Room) => room.participants.find((agent) => agent.id === id)!.readsRepo;
  const always = async () => {
    for (const allowed of [true, false]) {
      await refused(reads('nadie', allowed), 404, NOT_IN_ROOM);
      await refused(reads(visitor, allowed), 400, READER_IS_GUEST);
      await refused(reads(launched, allowed), 400, READER_IS_LAUNCHED);
    }
  };

  await always();
  for (const allowed of [true, false]) await refused(reads(ana.id, allowed), 409, REPO_NOT_SET);

  moderator.setRepo(room.id, repo('repo'));
  await always();
  await ignored(reads(ana.id, true));
  moderator.setEditor(room.id, ana.id);
  for (const allowed of [true, false]) await refused(reads(ana.id, allowed), 409, READER_IS_EDITOR);
  await done(reads(beto.id, false), 'Beto ya no puede leer el repo.', readsRepo(beto.id), false);
  await ignored(reads(beto.id, false));
  await done(reads(beto.id, true), 'Beto puede leer el repo.', readsRepo(beto.id), true);

  await openBlindRound();
  await always();
  for (const allowed of [true, false]) await refused(reads(ana.id, allowed), 409, READER_IS_EDITOR);
  await done(reads(beto.id, false), 'Beto ya no puede leer el repo.', readsRepo(beto.id), false);
});

test('cada rechazo al elegir el vocero llega con su código, y gana el que se mira primero', async (t) => {
  const { request, refused, ignored, done, external, guest, launched } = await setUp(t);
  const ana = external('Ana');
  const speaks = (agentId: string | null, fromWindow = true) => () => request('PUT', 'spokesperson', { agentId }, { fromWindow });

  for (const id of [null, launched, 'nadie']) await refused(speaks(id), 409, NOT_IN_METASALA);
  await refused(speaks(null, false), 403, WINDOW_ONLY);

  const link = guest('Mesa', true);
  const visitor = guest('Inés');
  for (const id of [null, launched, 'nadie']) await refused(speaks(id, false), 403, WINDOW_ONLY);
  await ignored(speaks(null));
  for (const id of ['nadie', 'human', link, visitor]) await refused(speaks(id), 400, SPOKESPERSON_NOT_AGENT);
  const spokesperson = (room: Room) => room.spokesperson;
  await done(speaks(launched), 'Caro es el vocero: propone textos para la mesa. Nada sube sin que lo mandes vos.', spokesperson, launched);
  await ignored(speaks(launched));
  await done(speaks(ana.id), 'Ana es el vocero: propone textos para la mesa. Nada sube sin que lo mandes vos.', spokesperson, ana.id);
  await done(speaks(null), 'La sala no tiene vocero: a la mesa solo sube lo que escribís vos.', spokesperson, null);
});

test('un pedido a los ajustes mira primero el origen, después su forma y recién entonces la sala; el del vocero, antes que la sala, mira que venga de la ventana', async (t) => {
  const { app, host, base, request } = await setUp(t);
  const nowhere = { roomId: 'no-existe' };
  const cases = [
    ['PUT', 'repo', {}, { path: null }],
    ['PUT', 'repo/editor', {}, { agentId: null }],
    ['PUT', 'spokesperson', {}, { agentId: null }],
    ['PATCH', 'rules', { responders: 'nadie' }, {}],
    ['PATCH', 'agents/nadie', {}, { readsRepo: true }],
  ] as const;
  for (const [method, path, malformed, valid] of cases) {
    const foreign = await app.inject({ method, url: `/api/rooms/no-existe/${path}`, headers: { host, origin: 'http://otro.example' }, payload: malformed });
    assert.deepEqual([foreign.statusCode, foreign.json()], [403, { message: 'Origen no permitido.', code: 'origin_not_allowed' }], path);
    const invalid = await request(method, path, malformed, nowhere);
    assert.deepEqual([invalid.status, invalid.body.code], [400, undefined], path);
    const missing = await request(method, path, valid, nowhere);
    assert.deepEqual([missing.status, missing.body.code], [404, 'room_not_found'], path);
  }
  for (const path of ['repo', join(base, 'no-existe')]) {
    const missing = await request('PUT', 'repo', { path }, nowhere);
    assert.deepEqual([missing.status, missing.body.code], [404, 'room_not_found'], path);
  }
  const outside = { ...nowhere, fromWindow: false };
  const shapeless = await request('PUT', 'spokesperson', {}, outside);
  assert.deepEqual([shapeless.status, shapeless.body.code], [400, undefined]);
  assert.deepEqual(await request('PUT', 'spokesperson', { agentId: null }, outside), { status: 403, body: WINDOW_ONLY });
});
