import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test, type TestContext } from 'node:test';
import { MAX_COMMIT_CHARS, type PendingChanges } from '../src/shared/types.ts';
import { inspect } from '../src/server/publish.ts';
import { onEnd, tempDir, until } from './helpers.ts';
import { setUp as setUpRoom, type FakeTurn, type Json } from './moderator-setup.ts';

async function setUp(t: TestContext, files: Record<string, string>) {
  const started = await setUpRoom(t);
  const { app, host, origin, db, room, adapter, moderator, say, ended, events } = started;
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  mkdirSync(root);
  for (const [path, content] of Object.entries(files)) write(path, content);
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  for (const setting of ['user.name=Persona', 'user.email=persona@example.com', 'commit.gpgsign=false', 'core.autocrlf=false']) {
    git('config', ...setting.split('='));
  }
  git('config', 'core.hooksPath', join(root, '.git', 'hooks'));
  git('add', '-A');
  git('commit', '-q', '-m', 'inicial');
  moderator.setRepo(room.id, root);
  moderator.setEditor(room.id, started.addAgent('Ana'));

  const inTurn = async (work: (turn: FakeTurn) => Promise<unknown>) => {
    let failure: unknown;
    adapter.scripts.push(async (turn) => {
      await work(turn).catch((error) => (failure = error));
      await turn.say('listo');
    });
    const before = events('turn_end').length;
    say('@Ana dale');
    await ended(before + 1);
    if (failure) throw failure;
  };
  const edit = async (turn: FakeTurn, path: string, old_text: string, new_text: string) => {
    const { revision } = await turn.call('repo_read', { path });
    return turn.call('repo_edit', { path, revision, old_text, new_text, reason: 'prueba' });
  };
  const request = async (method: 'GET' | 'POST', path: string, payload?: object) => {
    const url = `/api/rooms/${room.id}/${path}`;
    const response = await app.inject({ method, url, headers: { host, origin }, ...(payload && { payload }) });
    return [response.statusCode, response.json() as Json] as const;
  };
  const view = async () => (await request('GET', 'changes'))[1] as PendingChanges;
  const conflicts = ({ files: listed }: PendingChanges) => listed.map(({ path, conflict }) => [path, conflict]);
  const tree = (folder: string): [string, string][] =>
    readdirSync(folder).filter((name) => name !== '.git').sort().flatMap((name): [string, string][] => {
      const path = join(folder, name);
      return statSync(path).isDirectory() ? tree(path) : [[relative(root, path), readFileSync(path, 'base64')]];
    });
  const rowsIn = (table: string) => db.prepare(`SELECT COUNT(*) AS total FROM ${table} WHERE room_id = ?`).get(room.id)?.total;
  // Lo que un rechazo no puede haber tocado: la carpeta, la rama, lo preparado para commitear, los cambios pendientes, lo que quedó a medio publicar y el registro.
  const state = async () => [
    tree(root),
    git('rev-parse', 'HEAD'),
    git('ls-files', '--stage'),
    await view(),
    ['repo_publications', 'repo_commits'].map(rowsIn),
    ['repo_apply', 'repo_commit', 'repo_discard', 'notice'].map((type) => events(type).length),
  ];
  return { ...started, root, write, git, inTurn, edit, request, view, conflicts, state };
}

test('cada conflicto de un cambio pendiente llega con su código, y el rechazo de aplicar o commitear los lleva a todos adentro', async (t) => {
  const { root, write, inTurn, edit, request, view, conflicts, state } = await setUp(t, {
    'a.ts': 'a\n', 'b.ts': 'b\n', 'fijo.ts': 'f\n', 'ido.ts': 'i\n', 'src/d.ts': 'd\n', 'sano.ts': 's\n',
  });
  await inTurn(async (turn) => {
    for (const [path, old] of [['a.ts', 'a'], ['b.ts', 'b'], ['fijo.ts', 'f'], ['ido.ts', 'i'], ['src/d.ts', 'd'], ['sano.ts', 's']] as const) await edit(turn, path, old, 'X');
    await turn.call('repo_create', { path: 'nuevo.ts', content: 'x\n', reason: 'prueba' });
  });
  assert.deepEqual(conflicts(await view()).filter(([, conflict]) => conflict !== null), []);

  // Tres tienen además un segundo motivo, que no tiene que ganar: el enlace cambió, el que cambió es de solo lectura y detrás de la carpeta enlazada hay otro contenido.
  const outside = join(dirname(root), 'fuera');
  linkSync(join(root, 'a.ts'), join(dirname(root), 'duro.ts'));
  write('a.ts', 'otro\n');
  write('b.ts', 'mío\n');
  const fixed = ['b.ts', 'fijo.ts'].map((path) => join(root, path));
  fixed.forEach((path) => chmodSync(path, 0o444));
  onEnd(t, () => fixed.forEach((path) => chmodSync(path, 0o666)));
  rmSync(join(root, 'ido.ts'));
  write('nuevo.ts', 'también mío\n');
  renameSync(join(root, 'src'), outside);
  symlinkSync(outside, join(root, 'src'), 'junction');
  writeFileSync(join(outside, 'd.ts'), 'otro\n');

  const found = [
    ['a.ts', { message: 'es un enlace', code: 'conflict_link' }],
    ['b.ts', { message: 'cambió en tu carpeta', code: 'conflict_changed' }],
    ['fijo.ts', { message: 'es de solo lectura', code: 'conflict_read_only' }],
    ['ido.ts', { message: 'ya no está en tu carpeta', code: 'conflict_missing' }],
    ['nuevo.ts', { message: 'ya existe en tu carpeta', code: 'conflict_exists' }],
    ['sano.ts', null],
    ['src/d.ts', { message: 'la carpeta cambió o es un enlace', code: 'conflict_folder' }],
  ];
  const seen = await view();
  assert.deepEqual(conflicts(seen), found);

  const untouched = await state();
  const blocked = found.flatMap(([path, reason]) => (reason ? [{ message: `${path}: ${(reason as Json).message}`, code: 'conflict_in_file', values: { path, reason } }] : []));
  const refused = [409, {
    message:
      'No se aplicó nada. Hay archivos con conflictos: a.ts: es un enlace; b.ts: cambió en tu carpeta; fijo.ts: es de solo lectura; ' +
      'ido.ts: ya no está en tu carpeta; nuevo.ts: ya existe en tu carpeta; src/d.ts: la carpeta cambió o es un enlace.',
    code: 'apply_conflicts',
    values: { count: 6, files: blocked },
  }];
  assert.deepEqual(await request('POST', 'changes/apply', { token: seen.token }), refused);
  assert.deepEqual(await request('POST', 'changes/commit', { token: seen.token, head: seen.head, message: 'fix: prueba' }), refused);
  assert.deepEqual(await state(), untouched);

  const [status, left] = await request('POST', 'changes/discard', { token: seen.token, path: 'b.ts' });
  assert.deepEqual([status, conflicts(left as PendingChanges)], [200, found.filter(([path]) => path !== 'b.ts')]);
});

test('un archivo que no se puede mirar y una sala sin repo también son conflictos con código', async (t) => {
  const { root, db, room, inTurn, edit, view, conflicts } = await setUp(t, { 'a.ts': 'a\n' });
  assert.equal(inspect(root, { path: 'a\0.ts', before: 'x' }), 'conflict_unreadable');
  assert.equal(inspect(root, { path: 'a.ts', before: null }), 'conflict_exists');

  await inTurn((turn) => edit(turn, 'a.ts', 'a', 'X'));
  db.prepare('UPDATE rooms SET repo = NULL WHERE id = ?').run(room.id);
  assert.deepEqual(conflicts(await view()), [['a.ts', { message: 'la sala no tiene un repo', code: 'conflict_no_repo' }]]);
});

test('aplicar, commitear y descartar rechazan con el mismo código, y en el mismo orden de siempre', async (t) => {
  const { adapter, moderator, room, say, ended, inTurn, edit, request, view, state } = await setUp(t, { 'a.ts': 'a\n', 'b.ts': 'b\n' });
  await inTurn((turn) => edit(turn, 'a.ts', 'a', 'A'));
  const old = await view();
  await inTurn((turn) => edit(turn, 'b.ts', 'b', 'B'));
  const seen = await view();
  const untouched = await state();

  const asked = ({ token, head }: PendingChanges, path?: string) => [
    ['changes/apply', { token }],
    ['changes/commit', { token, head, message: 'fix: prueba' }],
    ['changes/discard', { token, ...(path && { path }) }],
  ] as const;
  const refusedAll = async (from: PendingChanges, status: number, problem: Json, path?: string) => {
    for (const [route, payload] of asked(from, path)) assert.deepEqual(await request('POST', route, payload), [status, problem], route);
    assert.deepEqual(await state(), untouched);
  };
  const stale = { message: 'Los cambios ya no son los que estabas viendo. Revisalos de nuevo.', code: 'changes_stale' };
  const running = { message: 'Se aplican o descartan sin ningún turno en curso: esperá a que termine, o cortalo.', code: 'changes_turn_running' };
  const none = { message: 'No hay cambios pendientes.', code: 'changes_none' };
  const wrongMessage = {
    message: `El mensaje del commit va sin caracteres invisibles ni espacios especiales, y con hasta ${MAX_COMMIT_CHARS} caracteres.`,
    code: 'commit_message_invalid',
    values: { max: MAX_COMMIT_CHARS },
  };

  await refusedAll(old, 409, stale);
  await refusedAll(old, 409, stale, 'no-esta.ts');
  assert.deepEqual(await request('POST', 'changes/commit', { token: old.token, head: old.head, message: ' ' }), [409, wrongMessage], 'el mensaje se mira antes');
  assert.deepEqual(
    await request('POST', 'changes/discard', { token: seen.token, path: 'no-esta.ts' }),
    [404, { message: 'Ese archivo no tiene cambios pendientes.', code: 'change_not_pending' }],
  );
  assert.deepEqual(await state(), untouched);

  const untilStopped = async (turn: FakeTurn) => {
    await turn.aborted();
    return { ok: false, exitCode: null };
  };
  adapter.scripts.push(untilStopped);
  say('@Ana seguí');
  await until(() => adapter.turns.length === 3);
  await refusedAll(old, 409, running, 'no-esta.ts');
  await refusedAll(seen, 409, running);
  assert.deepEqual(await request('POST', 'changes/commit', { token: seen.token, head: seen.head, message: ' ' }), [409, wrongMessage]);
  moderator.stop(room.id);
  await ended(3);

  assert.deepEqual((await request('POST', 'changes/discard', { token: seen.token }))[0], 200);
  for (const [route, payload] of asked(seen, 'a.ts')) assert.deepEqual(await request('POST', route, payload), [409, none], route);
  for (const [route, payload] of asked(old)) assert.deepEqual(await request('POST', route, payload), [409, none], route);

  adapter.scripts.push(untilStopped);
  say('@Ana otra vez');
  await until(() => adapter.turns.length === 4);
  for (const [route, payload] of asked(seen)) assert.deepEqual(await request('POST', route, payload), [409, running], `${route}, con un turno y sin cambios`);
  moderator.stop(room.id);
  await ended(4);
});
