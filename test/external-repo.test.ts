import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { requireOpen, type RepoAccess, type RepoUse } from '../src/server/rooms.ts';
import { texts } from '../src/shared/texts/index.ts';
import { refusalOf, tempDir, until } from './helpers.ts';
import { setUp as setUpRoom, type Json } from './moderator-setup.ts';

async function setUp(t: TestContext) {
  const started = await setUpRoom(t);
  const { agents, rooms, room, origin, app, host, moderator } = started;
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  mkdirSync(root);
  writeFileSync(join(root, 'a.txt'), 'hola\n');
  writeFileSync(join(root, '.env'), 'CLAVE=1\n');
  writeFileSync(join(root, 'prueba.cjs'), "console.log(require('node:fs').readFileSync('a.txt', 'utf8'))");
  execFileSync('git', ['init', '-q', root]);

  const enter = (name: string, bearer = false) => {
    const { token } = agents.create(name);
    const id = agents.idByToken(token)!;
    rooms.join(room.id, id);
    const call = async (tool: string, args: Json = {}): Promise<Json> => {
      const response = await fetch(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
          ...(bearer && { Authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: tool, arguments: { room: room.id, ...(!bearer && { key: token }), ...args } },
        }),
      });
      const text = await response.text();
      const { content, isError, structuredContent } = JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text).result;
      return isError ? { error: content[0].text, ...structuredContent } : JSON.parse(content[0].text);
    };
    return { id, call };
  };
  const request = async (method: 'PUT' | 'PATCH' | 'POST' | 'GET' | 'DELETE', path: string, payload?: object) => {
    const url = `/api/rooms/${room.id}/${path}`;
    const response = await app.inject({ method, url, headers: { host, origin }, ...(payload && { payload }) });
    return { status: response.statusCode, body: response.json() as Json };
  };
  const ana = enter('Ana');
  const beto = enter('Beto');
  moderator.setRepo(room.id, root);
  const allow = (id: string, readsRepo = true) => request('PATCH', `agents/${id}`, { readsRepo });
  return { ...started, root, ana, beto, request, allow, enter };
}

const reason = 'prueba';

const READS = [['repo_list', {}], ['repo_search', { query: 'hola' }], ['repo_read', { path: 'a.txt' }], ['repo_changes', {}], ['repo_run_result', {}]] as const;

test('un externo lee el repo desde que entra, sin poder editarlo', async (t) => {
  const { ana, beto, allow } = await setUp(t);
  assert.deepEqual((await ana.call('repo_list')).files, ['a.txt', 'prueba.cjs']);
  assert.equal((await ana.call('repo_read', { path: 'a.txt' })).content, 'hola\n');
  assert.match((await ana.call('repo_read', { path: '.env' })).error, /no se puede leer/);
  assert.equal((await ana.call('repo_edit', { path: 'a.txt', revision: 'x', old_text: 'hola', new_text: 'chau', reason })).error, texts().errors.repo_not_editor);
  assert.equal((await ana.call('repo_run', { command: 'npm test', reason })).error, texts().errors.repo_not_editor);

  assert.equal((await allow(ana.id, false)).status, 200);
  for (const [tool, args] of READS) assert.equal((await ana.call(tool, args)).error, texts().errors.repo_read_disabled, tool);
  assert.deepEqual((await beto.call('repo_list')).files, ['a.txt', 'prueba.cjs']);
  await allow(ana.id);
  assert.deepEqual((await ana.call('repo_list')).files, ['a.txt', 'prueba.cjs']);
});

test('el permiso sobre el repo se mira en cada uso, y cada rechazo lleva su código y su estado', async (t) => {
  const { ana, beto, allow, room, rooms, moderator } = await setUp(t);
  const refused = (access: RepoAccess) => {
    const problem = access.problem?.();
    return problem ? [problem.statusCode, problem.code] : null;
  };
  const held = rooms.repoAccess(room.id, beto.id, 'read');
  assert.equal(refused(held), null);
  assert.deepEqual(refused(rooms.repoAccess(room.id, ana.id, 'edit')), [409, 'repo_not_editor']);
  await allow(ana.id, false);
  assert.deepEqual(refused(rooms.repoAccess(room.id, ana.id, 'read')), [409, 'repo_read_disabled']);
  assert.deepEqual(refused(rooms.repoAccess(room.id, ana.id, 'edit')), [409, 'repo_read_disabled']);
  moderator.setRepo(room.id, null);
  assert.deepEqual(refused(held), [409, 'room_without_repo']);
  rooms.leave(room.id, beto.id, 'human');
  assert.deepEqual(refused(held), [409, 'repo_left_room']);
});

test('la lectura quitada no vuelve al entrar de nuevo, al salir ni al cambiar de repo', async (t) => {
  const { ana, beto, allow, room, rooms, moderator, root } = await setUp(t);
  const reads = (agentId: string) => rooms.find(room.id).participants.find(({ id }) => id === agentId)?.readsRepo;
  await allow(ana.id, false);

  await ana.call('room_join');
  assert.equal((await ana.call('repo_list')).error, texts().errors.repo_read_disabled);
  await ana.call('room_leave');
  await ana.call('room_join');
  assert.equal((await ana.call('repo_list')).error, texts().errors.repo_read_disabled);

  moderator.setRepo(room.id, null);
  assert.equal((await beto.call('repo_list')).error, texts().errors.room_without_repo);
  moderator.setRepo(room.id, root);
  assert.equal(reads(ana.id), false);
  assert.equal((await ana.call('repo_list')).error, texts().errors.repo_read_disabled);
  assert.deepEqual((await beto.call('repo_list')).files, ['a.txt', 'prueba.cjs']);

  await beto.call('room_leave');
  assert.deepEqual(rooms.find(room.id).absentReaders, ['Beto']);
  await beto.call('room_join');
  assert.deepEqual((await beto.call('repo_list')).files, ['a.txt', 'prueba.cjs']);
  assert.deepEqual(rooms.find(room.id).absentReaders, []);
});

test('el aviso de ingreso guarda si en ese momento podía leer', async (t) => {
  const { ana, beto, allow, room, rooms, moderator, root } = await setUp(t);
  const joins = () =>
    rooms.eventsSince(room.id, 0).flatMap(({ type, authorName, readsRepo }) => (type === 'join' ? [[authorName, readsRepo]] : []));
  assert.deepEqual(joins().slice(-2), [['Ana', false], ['Beto', false]]);
  await allow(ana.id, false);
  for (const agent of [ana, beto]) {
    await agent.call('room_leave');
    await agent.call('room_join');
  }
  assert.deepEqual(joins().slice(-2), [['Ana', false], ['Beto', true]]);
  await allow(beto.id, false);
  moderator.setRepo(room.id, null);
  moderator.setRepo(room.id, root);
  assert.deepEqual(joins().slice(-2), [['Ana', false], ['Beto', true]]);
});

test('quitar la lectura en una sala no la quita en otra', async (t) => {
  const { ana, allow, rooms, moderator, root } = await setUp(t);
  const other = rooms.create('Otra');
  moderator.setRepo(other.id, root);
  await ana.call('room_join', { room: other.id });
  await allow(ana.id, false);
  assert.equal((await ana.call('repo_list')).error, texts().errors.repo_read_disabled);
  assert.deepEqual((await ana.call('repo_list', { room: other.id })).files, ['a.txt', 'prueba.cjs']);
});

test('quien deja de ser editor conserva solo la lectura que ya tenía', async (t) => {
  const { ana, beto, request, room, rooms } = await setUp(t);
  rooms.setReadsRepo(room.id, ana.id, false);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  assert.deepEqual((await ana.call('repo_list')).files, ['a.txt', 'prueba.cjs']);
  const { readsRepo, repoAllowed } = rooms.find(room.id).participants.find(({ id }) => id === ana.id)!;
  assert.deepEqual([readsRepo, repoAllowed], [true, false]);
  await request('PUT', 'repo/editor', { agentId: beto.id });
  assert.equal((await ana.call('repo_list')).error, texts().errors.repo_read_disabled);
  await request('PUT', 'repo/editor', { agentId: null });
  assert.deepEqual((await beto.call('repo_list')).files, ['a.txt', 'prueba.cjs']);
});

test('salir deja la sala sin editor, con los cambios a salvo', async (t) => {
  const { ana, request, room, rooms, say, changes } = await setUp(t);
  assert.equal((await request('PUT', 'repo/editor', { agentId: ana.id })).status, 200);
  say('@Ana editá');
  const { revision } = await ana.call('repo_read', { path: 'a.txt' });
  await ana.call('repo_edit', { path: 'a.txt', revision, old_text: 'hola', new_text: 'chau', reason });
  await ana.call('repo_run', { command: 'npm test', reason });
  const { run } = rooms.find(room.id);
  await ana.call('room_leave');
  assert.equal(rooms.find(room.id).editor, null);
  assert.equal(rooms.find(room.id).run!.state, 'withdrawn');
  assert.equal((await request('POST', `runs/${run!.id}/approve`, { token: changes.token(room.id) })).status, 409);
  const { files } = changes.view(room.id);
  assert.deepEqual(files.map(({ path, authors }) => [path, authors]), [['a.txt', ['Ana']]]);
  await ana.call('room_join');
  assert.deepEqual((await ana.call('repo_list')).files, ['a.txt', 'prueba.cjs']);
  assert.equal((await ana.call('repo_edit', { path: 'a.txt', revision, old_text: 'hola', new_text: 'chau', reason })).error, texts().errors.repo_not_editor);
});

test('un externo edita la copia, con los mismos frenos que al escribir', async (t) => {
  const { ana, beto, request, root, room, rooms, say, changes } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  const { revision } = await ana.call('repo_read', { path: 'a.txt' });
  const edit = { path: 'a.txt', revision, old_text: 'hola', new_text: 'chau', reason };
  assert.equal((await ana.call('repo_edit', edit)).error, texts().errors.save_not_called);
  say('@Ana editá');
  rooms.setPaused(room.id, true);
  assert.equal((await ana.call('repo_edit', edit)).error, texts().errors.save_paused);
  rooms.setPaused(room.id, false);
  rooms.setMuted(room.id, ana.id, true);
  assert.equal((await ana.call('repo_create', { path: 'b.txt', content: 'b', reason })).error, texts().errors.save_muted);
  rooms.setMuted(room.id, ana.id, false);
  say('@Ana y @Beto, sigan');
  const edited = await ana.call('repo_edit', edit);
  assert.ok(edited.revision);
  assert.match((await ana.call('repo_edit', edit)).error, /cambió desde que lo leíste/);
  assert.equal((await beto.call('repo_edit', edit)).error, texts().errors.repo_not_editor);
  assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'hola\n');

  const seen = changes.token(room.id);
  await ana.call('repo_create', { path: 'b.txt', content: 'b', reason });
  assert.throws(() => changes.apply(room.id, seen), /ya no son|Revisalos/);
  changes.apply(room.id, changes.token(room.id));
  assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'chau\n');
});

test('los topes de un externo suman entre llamadas y vuelven a cero con la persona', async (t) => {
  const { ana, request, rooms, room, say } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  say('@Ana editá');
  await ana.call('repo_read', { path: 'a.txt' });
  await ana.call('repo_search', { query: 'hola' });
  await ana.call('repo_create', { path: 'b.txt', content: 'b', reason });
  const access = rooms.repoAccess(room.id, ana.id, 'edit');
  assert.ok(access.repoBytes > 0);
  assert.equal(access.repoEdits, 1);
  assert.equal(access.repoFiles.size, 0);
  assert.equal(access.repoChanged.size, 0);
  rooms.prepareExternalCharge(room.id, ana.id, 'repo_edit', 99)();
  rooms.prepareExternalCharge(room.id, ana.id, 'repo_read', 200_000 - access.repoBytes)();
  assert.match((await ana.call('repo_create', { path: 'c.txt', content: 'c', reason })).error, /100 ediciones/);
  assert.match((await ana.call('repo_read', { path: 'a.txt' })).error, /cupo de lectura/);
  say('@Ana seguí');
  assert.ok((await ana.call('repo_create', { path: 'c.txt', content: 'c', reason })).revision);
});

test('una edición que el tope rechaza deja la sala esperando a la persona, y levantarlo despierta al editor', async (t) => {
  const { ana, beto, request, rooms, room, say } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 1 });
  say('@Ana editá');
  await ana.call('read');
  assert.ok((await ana.call('send', { body: 'empiezo' })).seq);
  const create = (agent: typeof ana) => agent.call('repo_create', { path: 'b.txt', content: 'b', reason });
  assert.equal((await create(beto)).error, texts().errors.repo_not_editor);
  assert.equal(rooms.find(room.id).status, 'idle');
  assert.match((await create(ana)).error, /tope/);
  assert.equal(rooms.find(room.id).status, 'limit');

  const waiting = ana.call('wait', { timeout: 20 });
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 5 });
  assert.equal((await waiting).events.at(-1).type, 'rules');
  assert.ok((await create(ana)).revision);
});

for (const cover of ['la pausa', 'el silencio'] as const) {
  test(`con la ronda llena, ${cover} tapa el tope al editar por MCP: el editor se entera cuando termina y el tope queda registrado una vez`, async (t) => {
    const { ana, request, rooms, room, say } = await setUp(t);
    const [rejected, ends, set] =
      cover === 'la pausa'
        ? ([/pausa/, 'resume', (on: boolean) => rooms.setPaused(room.id, on)] as const)
        : ([/silencio/, 'unmute', (on: boolean) => rooms.setMuted(room.id, ana.id, on)] as const);
    await request('PUT', 'repo/editor', { agentId: ana.id });
    rooms.setRules(room.id, { maxAgentMessagesPerRound: 1 });
    say('@Ana editá');
    await ana.call('read');
    assert.ok((await ana.call('send', { body: 'empiezo' })).seq);
    const edits = [
      () => ana.call('repo_create', { path: 'b.txt', content: 'b', reason }),
      () => ana.call('doc_patch', { section: 'Idea', content: 'x', reason }),
    ];
    const limitNotices = () => rooms.eventsSince(room.id, 0).filter(({ type, author }) => type === 'pause' && author === 'system').length;

    set(true);
    for (const edit of edits) assert.match((await edit()).error, rejected);
    assert.deepEqual([rooms.find(room.id).status, limitNotices()], ['idle', 0]);
    await ana.call('read');
    const freed = ana.call('wait', { timeout: 20 });
    set(false);
    assert.equal((await freed).events.at(-1).type, ends);

    for (const edit of edits) assert.match((await edit()).error, /tope/);
    assert.deepEqual([rooms.find(room.id).status, limitNotices()], ['limit', 1]);
    await ana.call('read');
    const lifted = ana.call('wait', { timeout: 20 });
    rooms.setRules(room.id, { maxAgentMessagesPerRound: 5 });
    assert.equal((await lifted).events.at(-1).type, 'rules');
    for (const edit of edits) assert.ok((await edit()).revision);
  });
}

test('MCP explica el plazo de Sin tope y permite reintentar sin un mensaje humano', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const { ana, rooms, room } = await setUp(t);
  rooms.setRules(room.id, { unlimited: true });
  rooms.prepareExternalCharge(room.id, ana.id, 'repo_read', 200_000)();
  const error = await ana.call('repo_read', { path: 'a.txt' });
  assert.equal(error.code, 'resource_quota');
  assert.equal(error.resource, 'repo_read');
  assert.equal(error.retry_after_ms, 2);
  assert.equal(error.frozen, null);
  assert.ok(Number.isFinite(Date.parse(error.retry_at)));
  assert.match(error.error, /1 segundo\./);
  assert.ok(error.error.includes(`wait y until=${error.retry_at}`));
  assert.match(error.error, /leé las novedades con read/);
  assert.match(error.error, /tarea sigue vigente/);
  assert.match(error.error, /No publiques un aviso por cada espera/);
  now = 2;
  assert.equal((await ana.call('repo_read', { path: 'a.txt' })).content, 'hola\n');
});

test('un externo sin plazo detecta Sin tope con read aunque wait vuelva vacío', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const { ana, rooms, room } = await setUp(t);
  rooms.prepareExternalCharge(room.id, ana.id, 'repo_read', 200_000)();
  const error = await ana.call('repo_read', { path: 'a.txt' });
  assert.equal(error.retry_after_ms, null);
  assert.match(error.error, /si quita el tope/);
  assert.match(error.error, /timeout de hasta 200.*sin novedades, llamá a read/);
  await ana.call('read');
  rooms.setRules(room.id, { unlimited: true });
  assert.deepEqual((await ana.call('wait', { timeout: 0 })).events, []);
  const page = await ana.call('read');
  assert.ok(page.events.some((event: Json) => event.type === 'rules'));
  now = 2;
  assert.equal((await ana.call('repo_read', { path: 'a.txt' })).content, 'hola\n');
});

test('el resultado de una corrida despierta al externo que la pidió, y solo a él', async (t) => {
  const { ana, beto, request, room, rooms, say, changes, adapter, status } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  say('@Ana probá');
  await ana.call('read');
  await beto.call('read');
  const asked = await ana.call('repo_run', { command: `"${process.execPath}" prueba.cjs`, reason });
  assert.match(asked.next, /wait te avisa/);
  const waiting = ana.call('wait', { timeout: 20 });
  const other = beto.call('wait', { timeout: 3 });
  const { run } = rooms.find(room.id);
  const approved = await request('POST', `runs/${run!.id}/approve`, { token: changes.token(room.id) });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const { events } = await waiting;
  assert.equal(events.at(-1).type, 'run_end');
  assert.match((await ana.call('repo_run_result')).output, /hola/);
  assert.ok((await ana.call('send', { body: 'pasó' })).seq);
  assert.deepEqual((await other).events, []);
  assert.equal(adapter.turns.length, 0);
  await until(() => status() === 'idle');
});

test('la API no habilita a quien no corresponde', async (t) => {
  const { addAgent, allow, ana, request, moderator, room } = await setUp(t);
  const managed = addAgent('Claude');
  assert.equal((await allow(managed)).status, 400);
  assert.equal((await allow('nadie')).status, 404);
  assert.equal((await request('PUT', 'repo/editor', { agentId: 'human' })).status, 400);
  assert.equal((await request('PUT', 'repo/editor', { agentId: 'nadie' })).status, 400);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  assert.equal((await allow(ana.id, false)).status, 409);
  moderator.setRepo(room.id, null);
  assert.equal((await allow(ana.id)).status, 409);
});

test('el permiso sobre un repo no muestra lo que se corrió en otro', async (t) => {
  const { ana, request, rooms, room, say, changes, moderator, allow } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  say('@Ana probá');
  await ana.call('repo_run', { command: `"${process.execPath}" prueba.cjs`, reason });
  const { id } = rooms.find(room.id).run!;
  await request('POST', `runs/${id}/approve`, { token: changes.token(room.id) });
  await until(() => rooms.find(room.id).run!.state === 'passed');
  assert.equal((await ana.call('repo_run_result')).state, 'finished');
  const other = join(realpathSync.native(tempDir(t)), 'otro');
  mkdirSync(other);
  execFileSync('git', ['init', '-q', other]);
  await request('PUT', 'repo/editor', { agentId: null });
  moderator.setRepo(room.id, other);
  await allow(ana.id);
  assert.equal((await ana.call('repo_run_result')).error, texts().errors.run_result_missing);
  assert.equal((await ana.call('repo_run_result', { id })).error, texts().errors.run_result_missing);
});

const newFile = (root: string) => ({ root, path: 'b.txt', base: null, seen: null, content: Buffer.from('b'), reason });
const USES = [
  ['edit', 'save', 'repo_create', { path: 'b.txt', content: 'b', reason }],
  ['edit', 'save', 'repo_ready', { ready: false, note: 'Falta algo' }],
  ['commit', 'commit_request', 'repo_commit', { message: 'cambios' }],
  ['run', 'run_request', 'repo_run', { command: 'npm test', reason }],
] as const;

test('quien se conectó por su cuenta y edita avisa si los cambios están listos; los demás leen lo que dijo, y nadie más puede decirlo', async (t) => {
  const { ana, beto, request, rooms, room, say, allow } = await setUp(t);
  await allow(beto.id);
  say('@Ana y @Beto miren esto');
  const mark = { ready: false, note: 'Falta la revisión' };
  assert.equal((await ana.call('repo_ready', mark)).error, texts().errors.repo_not_editor);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  assert.equal((await ana.call('repo_ready', mark)).error, texts().errors.changes_none);

  const { next, ...saved } = await ana.call('repo_create', { path: 'b.txt', content: 'b', reason });
  assert.deepEqual([next, Object.keys(saved)], [undefined, ['path', 'revision']]);
  assert.deepEqual(await ana.call('repo_ready', mark), { next: texts().forAgents.replies.markedNotReady });
  const { revision, ready, files } = await beto.call('repo_changes');
  assert.deepEqual([ready, files.length], [false, 1]);
  assert.equal((await beto.call('repo_ready', { ready: true, note: 'Listo', revision })).error, texts().errors.repo_not_editor);
  assert.match((await ana.call('repo_ready', { ready: true, note: 'x'.repeat(201), revision })).error, /200/);

  await beto.call('read');
  assert.deepEqual(await ana.call('repo_ready', { ready: true, note: 'Suma un archivo', revision }), { next: texts().forAgents.replies.markedReady });
  const { events } = await beto.call('read');
  assert.deepEqual(events.map(({ type, body }: Json) => [type, body]), [['repo_ready', 'Ana marcó los cambios como listos para aplicar: Suma un archivo']]);
  assert.equal((await beto.call('repo_changes')).ready, true);
  assert.equal(rooms.find(room.id).changesMark?.state, 'ready');
});

test('lo que frena a quien edita el repo le dice qué no se hizo: guardar, proponer un commit o pedir una corrida', async (t) => {
  const { ana, request, rooms, room, say, setRule, addAgent, adapter, ended } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  const refused = async (motive: 'not_called' | 'paused' | 'muted' | 'stopped' | 'blind' | 'limit') => {
    for (const [use, family, tool, args] of USES) {
      const code = `${family}_${motive}` as const;
      assert.deepEqual(refusalOf(() => requireOpen(rooms.repoAccess(room.id, ana.id, use))), [409, code]);
      assert.equal((await ana.call(tool, args)).error, texts().errors[code], code);
    }
  };

  await refused('not_called');
  say('@Ana editá');
  rooms.setPaused(room.id, true);
  await refused('paused');
  rooms.setPaused(room.id, false);
  rooms.setMuted(room.id, ana.id, true);
  await refused('muted');
  rooms.setMuted(room.id, ana.id, false);
  rooms.stop(room.id);
  await refused('stopped');

  addAgent('Uno');
  addAgent('Dos');
  let inRound = Promise.resolve();
  adapter.scripts.push(async (turn) => {
    inRound = refused('blind');
    await inRound.catch(() => {});
    await turn.say('listo');
  });
  assert.equal((await request('POST', 'messages', { body: 'opinen', clientId: 'ciega', blind: true })).status, 201);
  await ended(2);
  await inRound;

  say('@Ana seguí');
  setRule('maxAgentMessagesPerRound', 1);
  await ana.call('read');
  assert.equal((await ana.call('send', { body: 'entra', client_id: 'a' })).published, true);
  await refused('limit');
  assert.equal(rooms.find(room.id).pendingChanges, 0);
  assert.equal(rooms.find(room.id).run, null);
});

test('el tope queda registrado cuando quien edita el repo quiere guardar, proponer un commit o pedir una corrida, y no cuando lee', async (t) => {
  const { ana, request, rooms, room, say, setRule } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  setRule('maxAgentMessagesPerRound', 1);
  for (const use of new Set(USES.map(([use]) => use))) {
    say('@Ana seguí');
    await ana.call('read');
    assert.equal((await ana.call('send', { body: 'entra', client_id: use })).published, true);
    rooms.repoAccess(room.id, ana.id, 'read');
    assert.equal(rooms.find(room.id).status, 'idle', use);
    rooms.repoAccess(room.id, ana.id, use);
    assert.equal(rooms.find(room.id).status, 'limit', use);
  }
});

test('lo que empezó antes de que la persona escribiera no se guarda, no se propone ni se pide', async (t) => {
  const { ana, request, rooms, room, say, changes, runs, root } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  say('@Ana editá');
  const before = (use: RepoUse) => rooms.repoAccess(room.id, ana.id, use);
  const [edit, commit, run, read] = [before('edit'), before('commit'), before('run'), before('read')];
  say('@Ana mejor otra cosa');
  assert.throws(() => changes.record(edit, newFile(root)), { statusCode: 409, code: 'save_round_over' });
  assert.throws(() => changes.propose(commit, 'cambios'), { statusCode: 409, code: 'commit_request_round_over' });
  assert.throws(() => runs.request(run, 'npm test', reason), { statusCode: 409, code: 'run_request_round_over' });
  assert.equal(refusalOf(() => requireOpen(read)), null);
});

test('el tope que llega mientras se prepara una edición también queda registrado', async (t) => {
  const { ana, request, rooms, room, say, changes, root } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 2 });
  say('@Ana editá');
  await ana.call('read');
  await ana.call('send', { body: 'empiezo' });
  const before = rooms.repoAccess(room.id, ana.id, 'edit');
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 1 });
  assert.equal(rooms.find(room.id).status, 'idle');
  assert.throws(() => changes.record(before, newFile(root)), { statusCode: 409, code: 'save_limit' });
  assert.equal(rooms.find(room.id).status, 'limit');
});

test('aplicar despierta al externo que edita, y solo a él', async (t) => {
  const { ana, beto, request, say, changes, room, rooms, adapter, moderator } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  const change = async (from: string, to: string) => {
    say('@Ana cambialo');
    const { revision } = await ana.call('repo_read', { path: 'a.txt' });
    assert.ok((await ana.call('repo_edit', { path: 'a.txt', revision, old_text: from, new_text: to, reason })).revision);
    await ana.call('read');
    await beto.call('read');
  };
  const apply = () => request('POST', 'changes/apply', { token: changes.token(room.id) });

  await change('hola', 'chau');
  const waiting = ana.call('wait', { timeout: 20 });
  const other = beto.call('wait', { timeout: 1 });
  rooms.setRules(room.id, { responders: 'all' });
  assert.equal((await apply()).status, 200);
  const { events } = await waiting;
  assert.equal(events.at(-1).type, 'repo_apply');
  assert.match(events.at(-1).body, /Le toca a Ana\.$/);
  assert.deepEqual((await other).events, []);
  assert.ok((await ana.call('send', { body: 'sigo' })).seq);
  assert.equal(adapter.turns.length, 0);

  await change('chau', 'otra');
  moderator.stop(room.id);
  await ana.call('read');
  assert.equal((await apply()).status, 200);
  assert.deepEqual((await ana.call('wait', { timeout: 0 })).events, []);
  assert.match((await ana.call('send', { body: 'sigo' })).error, /detenida/);

  await change('otra', 'final');
  await ana.call('room_leave');
  assert.equal((await apply()).status, 200);
  const last = rooms.eventsSince(room.id, 0).findLast(({ type }) => type === 'repo_apply')!;
  assert.deepEqual([last.called, /sin commitear\.$/.test(last.body!)], [[], true]);
});

test('en una sala archivada un externo lee, pero no cambia nada: ni sale, ni retira su pedido, ni edita', async (t) => {
  const { ana, request, say, room, rooms, moderator } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  say('@Ana mirá esto');
  await ana.call('read');
  const { seq } = await ana.call('send', { body: '¿Sigo?', ask: 'Decime si sigo' });
  const { revision } = await ana.call('repo_read', { path: 'a.txt' });
  moderator.archive(room.id);
  const before = [rooms.lastSeq(room.id), rooms.find(room.id).asks.length, rooms.find(room.id).editor];
  const changes: [string, Json?][] = [
    ['room_leave'],
    ['ask_done', { seq }],
    ['send', { body: 'sigo' }],
    ['mesa_propose', { text: 'hola' }],
    ['doc_patch', { section: 'Idea', content: 'x', reason }],
    ['repo_edit', { path: 'a.txt', revision, old_text: 'hola', new_text: 'chau', reason }],
    ['repo_ready', { ready: false, note: 'Falta algo' }],
    ['repo_create', { path: 'b.txt', content: 'b', reason }],
    ['repo_delete', { path: 'a.txt', revision, reason }],
    ['repo_run', { command: 'npm test', reason }],
    ['repo_commit', { message: 'fix: algo' }],
  ];
  const said: Json = {};
  for (const [tool, args] of changes) said[tool] = (await ana.call(tool, args)).error;
  assert.deepEqual(said, Object.fromEntries(changes.map(([tool]) => [tool, texts().errors.room_archived])));
  assert.deepEqual([rooms.lastSeq(room.id), rooms.find(room.id).asks.length, rooms.find(room.id).editor], before);
  const reads: [string, Json?][] = [['read'], ['doc_read'], ['repo_list'], ['repo_read', { path: 'a.txt' }], ['repo_changes']];
  for (const [tool, args] of reads) assert.equal((await ana.call(tool, args)).error, undefined, tool);

  rooms.setArchived(room.id, false);
  assert.equal((await ana.call('ask_done', { seq })).error, undefined);
  assert.equal((await ana.call('room_leave')).error, undefined);
});

for (const [round, rules, status, called] of [
  ['en el tope', { maxAgentMessagesPerRound: 1 }, 'limit', false],
  ['con la ronda llena', { maxAgentMessagesPerRound: 1 }, 'idle', false],
  ['con lugar en la ronda', { maxAgentMessagesPerRound: 2 }, 'idle', true],
  ['sin tope', { maxAgentMessagesPerRound: 1, unlimited: true }, 'idle', true],
] as const) {
  test(`${round}, aplicar ${called ? 'convoca' : 'no convoca'} al externo que edita`, async (t) => {
    const { ana, request, say, changes, room, rooms, events } = await setUp(t);
    await request('PUT', 'repo/editor', { agentId: ana.id });
    rooms.setRules(room.id, rules);
    say('@Ana cambialo');
    const { revision } = await ana.call('repo_read', { path: 'a.txt' });
    await ana.call('repo_edit', { path: 'a.txt', revision, old_text: 'hola', new_text: 'chau', reason });
    await ana.call('read');
    assert.ok((await ana.call('send', { body: 'listo' })).seq);
    if (status === 'limit') assert.match((await ana.call('send', { body: 'otra cosa' })).error, /tope/);
    assert.equal(rooms.find(room.id).status, status);

    assert.equal((await request('POST', 'changes/apply', { token: changes.token(room.id) })).status, 200);
    assert.deepEqual(events('repo_apply').at(-1)!.called, called ? [ana.id] : []);
    assert.equal((await ana.call('wait', { timeout: 0 })).events.length > 0, called);
  });
}

test('con una ronda a ciegas abierta, aplicar no convoca al externo ni le muestra las respuestas', async (t) => {
  const { ana, request, say, changes, room, rooms, adapter, addAgent, events } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  say('@Ana cambialo');
  const { revision } = await ana.call('repo_read', { path: 'a.txt' });
  await ana.call('repo_edit', { path: 'a.txt', revision, old_text: 'hola', new_text: 'chau', reason });
  addAgent('Claude');
  addAgent('Otro');
  adapter.scripts.push(async () => ({ ok: false, exitCode: 1, error: 'falló' }));
  adapter.scripts.push(async (turn) => void (await turn.say('secreto')));
  rooms.postMessage({ roomId: room.id, author: 'human', body: '¿qué opinan?', clientId: 'a', blind: true });
  await until(() => rooms.find(room.id).turn === null && events('turn_end').length === 2);
  await ana.call('read');
  assert.equal((await request('POST', 'changes/apply', { token: changes.token(room.id) })).status, 200);
  const applied = events('repo_apply').at(-1)!;
  assert.deepEqual(applied.called, []);
  assert.match(applied.body!, /Para que Ana siga, escribile\.$/);
  const page = await ana.call('wait', { timeout: 0 });
  assert.doesNotMatch(JSON.stringify(page), /secreto/);
});

function renewWhileGitWorks(t: TestContext, { agents, rooms }: Pick<Awaited<ReturnType<typeof setUp>>, 'agents' | 'rooms'>, name: string) {
  const access = rooms.repoAccess.bind(rooms);
  t.mock.method(rooms, 'repoAccess', (...args: Parameters<typeof access>) => {
    setImmediate(() => agents.renewToken(name));
    return access(...args);
  });
}

const INTERRUPTED = [
  ['la lista de archivos', 'repo_list', {}],
  ['una búsqueda', 'repo_search', { query: 'hola' }],
  ['una lectura', 'repo_read', { path: 'a.txt' }],
  ['el rechazo de una lectura', 'repo_read', { path: 'falta.txt' }],
  ['un archivo nuevo', 'repo_create', { path: 'b.txt', content: 'b', reason }],
  ['el rechazo de una edición', 'repo_edit', { path: 'a.txt', revision: 'otra', old_text: 'hola', new_text: 'chau', reason }],
] as const;

for (const [what, tool, args] of INTERRUPTED) {
  test(`renovarle la credencial al agente mientras Git trabaja deja sin entregar ${what}`, async (t) => {
    const context = await setUp(t);
    const { ana, request, say, rooms, room } = context;
    await request('PUT', 'repo/editor', { agentId: ana.id });
    say('@Ana editá');
    renewWhileGitWorks(t, context, 'Ana');
    assert.equal((await ana.call(tool, args)).error, texts().errors.key_invalid);
    assert.equal(rooms.find(room.id).pendingChanges, 0);
  });
}

test('una lectura del repo en curso tampoco se entrega si al agente le renuevan el token', async (t) => {
  const context = await setUp(t);
  const carla = context.enter('Carla', true);
  renewWhileGitWorks(t, context, 'Carla');
  assert.equal((await carla.call('repo_read', { path: 'a.txt' })).error, texts().errors.token_no_longer_valid);
});

const refuse = () => {
  throw new Error('credencial anterior');
};

test('cada pedido al repo comprueba su propia credencial, aunque el agente tenga otro en curso', async (t) => {
  const { ana, rooms, room } = await setUp(t);
  const previous = rooms.repoAccess(room.id, ana.id, 'read', refuse);
  const current = rooms.repoAccess(room.id, ana.id, 'read');
  assert.throws(() => requireOpen(previous), /credencial anterior/);
  assert.doesNotThrow(() => requireOpen(current));
});

test('una edición que se queda sin credencial mientras se prepara no anota el tope de la ronda', async (t) => {
  const { ana, request, rooms, room, say, changes, root, db } = await setUp(t);
  await request('PUT', 'repo/editor', { agentId: ana.id });
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 2 });
  say('@Ana editá');
  await ana.call('read');
  await ana.call('send', { body: 'empiezo' });
  let renewed = false;
  const inTransaction: boolean[] = [];
  const before = rooms.repoAccess(room.id, ana.id, 'edit', () => {
    inTransaction.push(db.isTransaction);
    if (renewed) throw new Error('credencial anterior');
  });
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 1 });
  renewed = true;
  assert.throws(() => changes.record(before, newFile(root)), /credencial anterior/);
  assert.equal(rooms.find(room.id).status, 'idle');
  assert.deepEqual(inTransaction, [true, true]);
});
