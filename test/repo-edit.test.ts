import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { PendingChanges } from '../src/shared/types.ts';
import { diffLines } from '../src/shared/diff.ts';
import { texts } from '../src/shared/texts/index.ts';
import { Changes, stateOf } from '../src/server/changes.ts';
import { cleanUp, hash, missingFolders, publish, rollBack } from '../src/server/publish.ts';
import { onEnd, refusalOf, tempDir, until } from './helpers.ts';
import { setUp as setUpRoom, type FakeTurn, type Json } from './moderator-setup.ts';

const CONFIG = ['-c', 'user.name=Persona', '-c', 'user.email=persona@example.com', '-c', 'commit.gpgsign=false'];

function write(root: string, path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function makeRoot(t: TestContext, files: Record<string, string | Uint8Array>): string {
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  mkdirSync(root);
  for (const [path, content] of Object.entries(files)) write(root, path, content);
  return root;
}

async function setUp(t: TestContext, files: Record<string, string | Uint8Array> = {}) {
  const started = await setUpRoom(t);
  const { app, host, origin, room, adapter, moderator, rooms, say, ended, events } = started;
  const root = makeRoot(t, files);
  execFileSync('git', ['init', '-q', root]);
  const agents = { Ana: started.addAgent('Ana'), Beto: started.addAgent('Beto') };
  moderator.setRepo(room.id, root);
  moderator.setEditor(room.id, agents.Ana);

  const inTurn = async (work: (turn: FakeTurn) => Promise<unknown>, name: keyof typeof agents = 'Ana') => {
    let failure: unknown;
    if (rooms.find(room.id).editor) moderator.setEditor(room.id, agents[name]);
    adapter.scripts.push(async (turn) => {
      await work(turn).catch((error) => (failure = error));
      await turn.say('listo');
    });
    const before = events('turn_end').length;
    say(`@${name} dale`);
    await ended(before + 1);
    if (failure) throw failure;
  };
  const read = (turn: FakeTurn, path: string) => turn.call('repo_read', { path });
  const edit = async (turn: FakeTurn, path: string, old_text: string, new_text: string) => {
    const { revision } = await read(turn, path);
    return turn.call('repo_edit', { path, revision, old_text, new_text, reason: 'prueba' });
  };
  const create = (turn: FakeTurn, path: string, content = 'x\n') =>
    turn.call('repo_create', { path, content, reason: 'prueba' });
  const remove = async (turn: FakeTurn, path: string) =>
    turn.call('repo_delete', { path, revision: (await read(turn, path)).revision, reason: 'prueba' });
  const request = async (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) => {
    const url = `/api/rooms/${room.id}/${path}`;
    const response = await app.inject({ method, url, headers: { host, origin }, ...(payload && { payload }) });
    return { status: response.statusCode, body: response.json() as Json };
  };
  const view = async () => (await request('GET', 'changes')).body as PendingChanges;
  const apply = async (token?: string) => request('POST', 'changes/apply', { token: token ?? (await view()).token });
  const onDisk = (path: string) => readFileSync(join(root, path), 'utf8');
  const leftovers = () =>
    readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.salas-/.test(name));
  const pending = () => rooms.find(room.id).pendingChanges;
  return { ...started, root, agents, inTurn, read, edit, create, remove, request, view, apply, onDisk, leftovers, pending };
}

test('los agentes comparten una copia y nada llega a la carpeta hasta aplicarlo', async (t) => {
  const { inTurn, read, edit, create, remove, view, apply, onDisk, leftovers, events, root, adapter, pending } = await setUp(t, {
    'src/a.ts': '﻿uno\r\ndos\r\ntres',
    'src/b.ts': 'b\n',
    'c.txt': 'c\n',
  });
  await inTurn(async (turn) => {
    const first = await edit(turn, 'SRC\\a.ts', 'dos\ntres', "DOS $& $'\ntres");
    assert.equal(first.path, 'src/a.ts');
    const second = { path: 'src/a.ts', revision: first.revision, old_text: 'uno', new_text: 'UNO', reason: 'prueba' };
    assert.ok((await turn.call('repo_edit', second)).revision);
    assert.equal((await create(turn, 'SRC/nueva/d.ts', 'uno\r\ndos\r\n')).path, 'src/nueva/d.ts');
    assert.equal((await remove(turn, 'c.txt')).deleted, true);
    assert.deepEqual((await turn.call('repo_list', {})).files, ['src/a.ts', 'src/b.ts', 'src/nueva/d.ts']);
    assert.equal((await read(turn, 'c.txt')).error, texts().errors.repo_file_missing);
  });
  assert.equal(onDisk('src/a.ts'), '﻿uno\r\ndos\r\ntres');
  assert.ok(existsSync(join(root, 'c.txt')) && !existsSync(join(root, 'src/nueva')));
  assert.deepEqual(events('turn_end')[0]!.repoChanged, ['src/a.ts', 'src/nueva/d.ts', 'c.txt']);

  await inTurn(async (turn) => {
    assert.match(turn.request.prompt, /"path":"src\/a\.ts","change":"modified","by":\["Ana"\]/);
    assert.equal((await turn.call('repo_changes', {})).files.length, 3);
    assert.match((await turn.call('repo_changes', { path: 'src/a.ts' })).diff, /^-.?uno\n-dos\n\+.?UNO\n\+DOS/);
    assert.deepEqual((await turn.call('repo_search', { query: 'DOS $&' })).matches.map(({ line }: Json) => line), [2]);
    await edit(turn, 'src/a.ts', 'UNO', 'uno!');
  }, 'Beto');
  assert.ok(adapter.turns.length === 2);

  const seen = await view();
  assert.deepEqual(seen.files.map(({ path, kind, authors, conflict }) => [path, kind, authors, conflict]), [
    ['c.txt', 'deleted', ['Ana'], null],
    ['src/a.ts', 'modified', ['Ana', 'Beto'], null],
    ['src/nueva/d.ts', 'created', ['Ana'], null],
  ]);
  const applied = await apply(seen.token);
  assert.deepEqual([applied.status, applied.body.files], [200, []]);
  assert.equal(onDisk('src/a.ts'), "﻿uno!\r\nDOS $& $'\r\ntres");
  assert.equal(onDisk('src/nueva/d.ts'), 'uno\ndos\n');
  assert.ok(!existsSync(join(root, 'c.txt')));
  assert.deepEqual(leftovers(), []);
  assert.deepEqual([pending(), events('repo_apply').length], [0, 1]);
});

test('en Mac, un nombre con acentos es el mismo archivo, esté compuesto o descompuesto', { skip: process.platform !== 'darwin' }, async (t) => {
  const { inTurn, read, edit, create, view, apply, onDisk } = await setUp(t, { 'reposición/ñandú.txt': 'uno\n' });
  await inTurn(async (turn) => {
    const { path, revision } = await edit(turn, 'reposición/ñandú.txt'.normalize('NFD'), 'uno', 'dos');
    assert.equal(path, 'reposición/ñandú.txt');
    assert.equal((await read(turn, 'reposición/ñandú.txt')).revision, revision);
    assert.deepEqual((await turn.call('repo_list', { path: 'reposición'.normalize('NFD') })).files, ['reposición/ñandú.txt']);
    assert.equal((await create(turn, 'café.txt'.normalize('NFD'))).path, 'café.txt');
    assert.equal((await create(turn, 'café.txt')).error, texts().errors.edit_file_exists);
  });
  assert.deepEqual((await view()).files.map(({ path }) => path).sort(), ['café.txt', 'reposición/ñandú.txt']);
  assert.equal((await apply()).status, 200);
  assert.equal(onDisk('reposición/ñandú.txt'), 'dos\n');
});

test('una edición exige haber leído lo último y un texto único', async (t) => {
  const { root, inTurn, read, edit, create, remove, pending } = await setUp(t, {
    'a.ts': 'x\nx\nuno\n',
    'mixto.txt': 'a\r\nb\nc',
    'latino.txt': Buffer.from('a\xf1o', 'latin1'),
    'casi.txt': `inicio\n${'x'.repeat(999_990)}`,
    'enlace': 'a.ts',
  });
  const blob = execFileSync('git', ['-C', root, 'hash-object', '-w', '--stdin'], { input: 'a.ts', encoding: 'utf8' }).trim();
  execFileSync('git', ['-C', root, 'update-index', '--add', '--cacheinfo', `120000,${blob},enlace`]);
  let stale = '';
  await inTurn(async (turn) => {
    stale = (await read(turn, 'a.ts')).revision;
    const refused = [
      [() => edit(turn, 'a.ts', 'x', 'y'), 'edit_old_text_repeated'],
      [() => edit(turn, 'a.ts', 'nada', 'y'), 'edit_old_text_missing'],
      [() => edit(turn, 'a.ts', 'uno', 'uno'), 'edit_unchanged'],
      [() => edit(turn, 'a.ts', 'uno', 'u\0'), 'edit_text_invalid'],
      [() => edit(turn, 'mixto.txt', 'a', 'b'), 'edit_mixed_line_endings'],
      [() => edit(turn, 'latino.txt', 'a', 'b'), 'edit_not_utf8'],
      [() => remove(turn, 'latino.txt'), 'edit_not_utf8'],
      [() => edit(turn, 'casi.txt', 'inicio', 'inicio y algo más'), 'edit_too_large'],
      [() => edit(turn, 'enlace', 'a.ts', 'b.ts'), 'edit_is_link'],
      [() => remove(turn, 'enlace'), 'edit_is_link'],
      [() => create(turn, 'A.ts'), 'edit_file_exists'],
      [() => turn.call('repo_changes', { path: 'a.ts' }), 'change_not_pending'],
    ] as const;
    for (const [attempt, code] of refused) assert.equal((await attempt()).error, texts().errors[code], code);
  });
  await inTurn((turn) => edit(turn, 'a.ts', 'uno', 'dos'), 'Beto');
  await inTurn(async (turn) => {
    const change = { path: 'a.ts', revision: stale, old_text: 'dos', new_text: 'tres', reason: 'prueba' };
    assert.equal((await turn.call('repo_edit', change)).error, texts().errors.edit_file_changed);
    assert.equal(pending(), 1);
    assert.ok((await edit(turn, 'a.ts', 'dos', 'uno')).revision);
  });
  assert.equal(pending(), 0);
});

test('no se puede crear nada afuera, excluido, ignorado ni con nombres que Windows interpreta', async (t) => {
  const { inTurn, create, root, pending } = await setUp(t, {
    '.gitignore': 'ignorado/\n',
    'archivo': 'x',
    'src/a.ts': 'x',
  });
  writeFileSync(join(root, '.git/info/exclude'), 'privado/\n');
  const outside = join(dirname(root), 'fuera');
  mkdirSync(outside);
  symlinkSync(outside, join(root, 'junction'), 'junction');
  symlinkSync(join(root, 'src'), join(root, 'interna'), 'junction');
  execFileSync('git', ['init', '-q', join(root, 'ajeno')]);
  execFileSync('git', ['-C', join(root, 'ajeno'), ...CONFIG, 'commit', '-q', '--allow-empty', '-m', 'inicial']);
  execFileSync('git', ['-C', root, 'add', 'ajeno'], { stdio: 'ignore' });
  const refused = [
    ['../fuera/x.ts', 'edit_path_invalid'],
    ['src/../../fuera/x.ts', 'edit_path_invalid'],
    [join(outside, 'x.ts'), 'edit_path_invalid'],
    ['/x.ts', 'edit_path_invalid'],
    ['//localhost/c$/x.ts', 'edit_path_invalid'],
    ['junction/x.ts', 'edit_folder_invalid'],
    ['interna/x.ts', 'edit_folder_invalid'],
    ['archivo/x.ts', 'edit_folder_invalid'],
    ['archivo::$DATA', 'edit_path_invalid'],
    ['a.ts:oculto', 'edit_path_invalid'],
    ['.git/hooks/pre-commit', 'edit_path_excluded'],
    ['.GIT/config', 'edit_path_excluded'],
    ['.git./config', 'edit_path_invalid'],
    ['.git /config', 'edit_path_invalid'],
    ['.env', 'edit_path_excluded'],
    ['sub/.env.local', 'edit_path_excluded'],
    ['clave.pem', 'edit_path_excluded'],
    ['salas-data/x.ts', 'edit_path_excluded'],
    ['ignorado/x.ts', 'edit_git_ignored'],
    ['privado/x.ts', 'edit_git_ignored'],
    ['ajeno/x.ts', 'edit_git_rejects_path'],
    ['NUL', 'edit_path_invalid'],
    ['src/con.txt', 'edit_path_invalid'],
    ['com1 .txt', 'edit_path_invalid'],
    ['punto.', 'edit_path_invalid'],
    ['espacio ', 'edit_path_invalid'],
    ['a//b.ts', 'edit_path_invalid'],
    ['src', 'edit_file_exists'],
    ['x.ts.salas-12345678.old', 'edit_path_excluded'],
    ['x'.repeat(260), 'edit_path_too_long'],
  ] as const;
  await inTurn(async (turn) => {
    for (const [path, code] of refused) assert.equal((await create(turn, path)).error, texts().errors[code], path);
    // Qué lo frena depende de que el disco tenga nombres cortos.
    if (process.platform === 'win32') assert.ok((await create(turn, 'GIT~1/hooks/pre-commit')).error);
    for (const path of ['--all', '[ab].ts', 'ñandú.ts', '.env.example']) {
      assert.equal((await create(turn, path)).path, path);
    }
    assert.equal((await create(turn, '--all/x.ts')).error, texts().errors.edit_path_clash);
  });
  assert.equal(pending(), 4);
  assert.deepEqual(readdirSync(outside), []);
});

test('el agente no puede cambiar las reglas de lo ignorado para crear algo ignorado', async (t) => {
  const { inTurn, edit, create } = await setUp(t, { '.gitignore': 'privado/\n' });
  await inTurn(async (turn) => {
    assert.ok((await edit(turn, '.gitignore', 'privado/', '# nada')).revision);
    assert.equal((await create(turn, 'privado/x.ts')).error, texts().errors.edit_git_ignored);
  });
});

test('si un archivo cambió en la carpeta, no se aplica nada y se puede descartar solo ese', async (t) => {
  const { inTurn, edit, create, view, apply, onDisk, root, request, leftovers } = await setUp(t, {
    'a.ts': 'a\n',
    'b.ts': 'b\n',
    'c.ts': 'c\n',
  });
  await inTurn(async (turn) => {
    await edit(turn, 'a.ts', 'a', 'A');
    await edit(turn, 'b.ts', 'b', 'B');
    await create(turn, 'nuevo.ts');
  });
  write(root, 'b.ts', 'mío\n');
  write(root, 'nuevo.ts', 'también mío\n');
  write(root, 'c.ts', 'sin relación\n');
  const failed = await apply();
  assert.equal(failed.status, 409);
  assert.match(failed.body.message, /b\.ts: cambió en tu carpeta; nuevo\.ts: ya existe/);
  assert.deepEqual([onDisk('a.ts'), onDisk('b.ts'), onDisk('nuevo.ts')], ['a\n', 'mío\n', 'también mío\n']);

  for (const path of ['b.ts', 'nuevo.ts']) {
    assert.equal((await request('POST', 'changes/discard', { token: (await view()).token, path })).status, 200);
  }
  assert.equal((await apply()).status, 200);
  assert.deepEqual([onDisk('a.ts'), onDisk('b.ts'), onDisk('c.ts')], ['A\n', 'mío\n', 'sin relación\n']);
  assert.deepEqual(leftovers(), []);
});

test('no aplica a través de una carpeta reemplazada por un enlace ni sobre un enlace duro', async (t) => {
  const { inTurn, edit, apply, root } = await setUp(t, { 'src/a.ts': 'a\n', 'b.ts': 'b\n' });
  await inTurn(async (turn) => {
    await edit(turn, 'src/a.ts', 'a', 'A');
    await edit(turn, 'b.ts', 'b', 'B');
  });
  const outside = join(dirname(root), 'fuera');
  renameSync(join(root, 'src'), outside);
  symlinkSync(outside, join(root, 'src'), 'junction');
  linkSync(join(root, 'b.ts'), join(dirname(root), 'duro.ts'));
  const { body } = await apply();
  assert.match(body.message, /b\.ts: es un enlace; src\/a\.ts: la carpeta cambió o es un enlace/);
  assert.equal(readFileSync(join(outside, 'a.ts'), 'utf8'), 'a\n');
});

test('con un archivo abierto por otro programa deshace todo y se puede reintentar', { skip: process.platform !== 'win32' }, async (t) => {
  const { inTurn, edit, create, remove, apply, onDisk, root, leftovers, pending, db } = await setUp(t, {
    'a.ts': 'a\n',
    'b.ts': 'b\n',
    'c.ts': 'c\n',
  });
  await inTurn(async (turn) => {
    await edit(turn, 'a.ts', 'a', 'A');
    await remove(turn, 'b.ts');
    await edit(turn, 'c.ts', 'c', 'C');
    await create(turn, 'aa/bb/nuevo.ts');
  });
  const script = `$f = [IO.File]::Open('${join(root, 'c.ts')}', 'Open', 'Read', 'Read'); 'listo'; [Console]::In.ReadLine(); $f.Close()`;
  const locker = spawn('powershell.exe', ['-NoProfile', '-Command', script]);
  onEnd(t, () => locker.kill());
  await once(locker.stdout, 'data');
  t.mock.method(console, 'error', () => {});
  const failed = await apply();
  assert.deepEqual(failed, {
    status: 409,
    body: {
      message: 'No se pudieron aplicar los cambios, así que los deshice. Si tenés alguno de esos archivos abierto en otro programa, cerralo y probá de nuevo.',
      code: 'apply_undone',
    },
  });
  assert.deepEqual([onDisk('a.ts'), onDisk('b.ts'), onDisk('c.ts')], ['a\n', 'b\n', 'c\n']);
  assert.ok(!existsSync(join(root, 'aa')));
  assert.deepEqual([leftovers(), pending()], [[], 4]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM repo_publications').get()!.n, 0);

  const closed = once(locker, 'close');
  locker.stdin.end('\n');
  await closed;
  assert.equal((await apply()).status, 200);
  assert.deepEqual([onDisk('a.ts'), existsSync(join(root, 'b.ts')), onDisk('c.ts')], ['A\n', false, 'C\n']);
});

function plan(root: string, files: Record<string, [string | null, string | null]>) {
  const steps = Object.entries(files).map(([path, [before, after]]) => ({
    path,
    before: before === null ? null : hash(before),
    after: after === null ? null : hash(after),
  }));
  const contents = new Map(
    Object.entries(files).flatMap(([path, [, after]]) => (after === null ? [] : [[path, Buffer.from(after)] as const])),
  );
  return { publication: { id: 'aaaaaaaa', root, steps, newFolders: missingFolders(root, steps) }, contents };
}

test('después de una caída en cualquier punto, deshacer deja la carpeta como estaba', (t) => {
  const original = { 'a.ts': 'a', 'b.ts': 'b', 'c.ts': 'c' };
  const change = {
    'a.ts': ['a', 'A'],
    'b.ts': ['b', null],
    'x/y/n.ts': [null, 'n'],
    'c.ts': ['c', 'C'],
  } satisfies Record<string, [string | null, string | null]>;
  for (let step = 0; step <= 4; step++) {
    for (const phase of ['antes', 'apartado', 'enlazado']) {
      const root = makeRoot(t, original);
      const { publication, contents } = plan(root, change);
      publish({ ...publication, steps: publication.steps.slice(0, step) }, contents);
      for (const { path, after } of publication.steps.slice(step)) {
        if (after !== null) write(root, `${path}.salas-aaaaaaaa.new`, contents.get(path)!);
      }
      const current = publication.steps[step];
      if (current && phase !== 'antes') {
        const target = join(root, current.path);
        if (current.before !== null) renameSync(target, `${target}.salas-aaaaaaaa.old`);
        if (current.after !== null && phase === 'enlazado') linkSync(`${target}.salas-aaaaaaaa.new`, target);
      }
      assert.deepEqual(rollBack(publication), []);
      assert.deepEqual(rollBack(publication), []);
      assert.deepEqual(readdirSync(root).sort(), ['a.ts', 'b.ts', 'c.ts'], `${step} ${phase}`);
      for (const [path, content] of Object.entries(original)) assert.equal(readFileSync(join(root, path), 'utf8'), content);
    }
  }
});

test('deshacer y ordenar nunca pisan lo que otro programa guardó en el medio', (t) => {
  const root = makeRoot(t, { 'a.ts': 'a', 'b.ts': 'b' });
  const { publication, contents } = plan(root, { 'a.ts': ['a', 'A'], 'b.ts': ['b', 'B'], 'n.ts': [null, 'n'] });
  publish(publication, contents);
  write(root, 'a.ts', 'mío');
  write(root, 'n.ts', 'también mío');
  assert.deepEqual(rollBack(publication), ['a.ts.salas-aaaaaaaa.old']);
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  assert.deepEqual([read('a.ts'), read('a.ts.salas-aaaaaaaa.old'), read('b.ts'), read('n.ts')], ['mío', 'a', 'b', 'también mío']);

  const second = makeRoot(t, { 'a.ts': 'guardado justo antes' });
  const late = plan(second, { 'a.ts': ['a', 'A'] });
  assert.throws(() => publish(late.publication, late.contents), /cambió mientras/);
  assert.deepEqual(rollBack(late.publication), []);
  assert.equal(readFileSync(join(second, 'a.ts'), 'utf8'), 'guardado justo antes');

  const third = makeRoot(t, { 'a.ts': 'a' });
  const done = plan(third, { 'a.ts': ['a', 'A'] });
  publish(done.publication, done.contents);
  write(third, 'a.ts.salas-aaaaaaaa.old', 'escrito con el archivo ya apartado');
  assert.deepEqual(cleanUp(done.publication), ['a.ts.salas-aaaaaaaa.old']);
});

test('al reabrir, deshace una aplicación interrumpida y termina de ordenar una completa', async (t) => {
  const { db, rooms, room, inTurn, edit, root, onDisk, leftovers, events, pending, apply } = await setUp(t, { 'a.ts': 'a' });
  await inTurn((turn) => edit(turn, 'a.ts', 'a', 'A'));
  const { publication, contents } = plan(root, { 'a.ts': ['a', 'A'] });
  const insert = (state: string) =>
    db.prepare('INSERT INTO repo_publications VALUES (?, ?, ?, ?)').run(publication.id, room.id, state, JSON.stringify(publication));
  insert('applying');
  publish(publication, contents);
  assert.equal(onDisk('a.ts'), 'A');
  new Changes(db, rooms).recover();
  assert.deepEqual([onDisk('a.ts'), leftovers(), pending()], ['a', [], 1]);
  assert.match(events('notice')[0]!.body!, /La app se cerró/);

  insert('applied');
  publish(publication, contents);
  new Changes(db, rooms).recover();
  assert.deepEqual([onDisk('a.ts'), leftovers()], ['A', []]);
  assert.equal(events('notice').length, 1);

  rmSync(join(root, 'a.ts'));
  assert.match((await apply()).body.message, /ya no está/);
});

test('no se aplica lo que no se vio, ni con un turno en curso', async (t) => {
  const { adapter, inTurn, edit, view, apply, request, say, ended, onDisk, moderator, room } = await setUp(t, { 'a.ts': 'a\n' });
  await inTurn((turn) => edit(turn, 'a.ts', 'a', 'b'));
  const old = (await view()).token;
  await inTurn((turn) => edit(turn, 'a.ts', 'b', 'c'));
  assert.match((await apply(old)).body.message, /ya no son los que estabas viendo/);

  adapter.scripts.push(async (turn) => {
    await turn.aborted();
    return { ok: false, exitCode: null };
  });
  say('@Ana seguí');
  await until(() => adapter.turns.length === 3);
  const { token } = await view();
  assert.match((await apply(token)).body.message, /sin ningún turno en curso/);
  assert.equal((await request('POST', 'changes/discard', { token })).status, 409);
  moderator.stop(room.id);
  await ended(3);
  assert.equal((await apply(token)).status, 200);
  assert.equal(onDisk('a.ts'), 'c\n');
  assert.match((await apply(token)).body.message, /No hay cambios/);
});

test('cortar el turno o cambiar el permiso impide que una edición en vuelo se guarde', async (t) => {
  const { adapter, rooms, room, say, ended, pending, moderator, create } = await setUp(t, { 'a.ts': 'a\n' });
  let outcome: Promise<Json> | undefined;
  adapter.scripts.push(async (turn) => {
    outcome = create(turn, 'b.ts');
    await turn.aborted();
    return { ok: false, exitCode: null };
  });
  const find = rooms.find.bind(rooms);
  let scheduled = false;
  t.mock.method(rooms, 'find', (reference: string) => {
    if (!scheduled && new Error().stack!.includes('requireEditable')) {
      scheduled = true;
      setImmediate(() => moderator.setEditor(room.id, null));
    }
    return find(reference);
  });
  say('@Ana creá');
  await until(() => adapter.turns.length === 1);
  await ended(1);
  assert.equal((await outcome!).error, texts().errors.turn_over);
  assert.equal(pending(), 0);
});

test('cada rechazo de guardar un cambio o de proponer un commit lleva su código y su estado', async (t) => {
  const { inTurn, create, changes, moderator, rooms, room, agents, pending } = await setUp(t, { 'a.ts': 'a\n' });
  const root = rooms.find(room.id).repo!;
  const change = (given: object = {}) => ({ root, path: 'b.ts', base: null, seen: null, content: Buffer.from('x\n'), reason: 'prueba', ...given });
  await inTurn(async (turn) => {
    const real = moderator.turnByToken(turn.request.token)!;
    const record = (given?: object) => refusalOf(() => changes.record(real, change(given)));
    const propose = () => refusalOf(() => changes.propose(real, 'feat: algo'));
    assert.equal((await turn.call('repo_commit', { message: 'feat: algo' })).error, texts().errors.commit_request_no_changes);
    assert.deepEqual(propose(), [409, 'commit_request_no_changes']);
    assert.deepEqual(record({ root: join(root, 'otra') }), [409, 'edit_access_changed']);
    assert.deepEqual(record({ seen: 'otra' }), [409, 'edit_pending_changed']);

    real.repoEdits = 100;
    assert.equal((await create(turn, 'b.ts')).error, 'Llegaste a 100 ediciones en este turno. Respondé con send.');
    assert.deepEqual(record(), [409, 'edit_turn_full']);
    real.repoEdits = 0;

    // Desde la pantalla, cambiar el editor corta antes su turno: acá se cambia por debajo para llegar a estas defensas.
    rooms.setEditor(room.id, agents.Beto);
    assert.deepEqual([record(), propose()], [[409, 'edit_access_changed'], [409, 'commit_request_not_editor']]);
    rooms.setEditor(room.id, agents.Ana);

    await turn.say('listo');
    assert.equal((await create(turn, 'b.ts')).error, texts().errors.edit_turn_over);
    assert.equal((await turn.call('repo_commit', { message: 'feat: algo' })).error, texts().errors.commit_request_turn_over);
    assert.deepEqual([record(), propose()], [[409, 'edit_turn_over'], [409, 'commit_request_turn_over']]);
  });
  await inTurn(async (turn) => {
    const real = moderator.turnByToken(turn.request.token)!;
    await turn.call('pass', {});
    assert.deepEqual(refusalOf(() => changes.record(real, change())), [409, 'edit_turn_over']);
    assert.deepEqual(refusalOf(() => changes.propose(real, 'feat: algo')), [409, 'commit_request_turn_over']);
  });
  assert.equal(pending(), 0);
});

test('los cambios pendientes tienen un máximo de peso, que cuenta la versión anterior de cada archivo, y un máximo de archivos', async (t) => {
  const { inTurn, changes, moderator, rooms, room, request, view, pending } = await setUp(t, { 'a.ts': 'a\n' });
  const root = rooms.find(room.id).repo!;
  const recorder = (turn: FakeTurn) => {
    const real = moderator.turnByToken(turn.request.token)!;
    return (path: string, given: object = {}) =>
      refusalOf(() => changes.record(real, { root, path, base: null, seen: null, content: Buffer.from('x\n'), reason: 'prueba', ...given }));
  };
  const before = Buffer.alloc(1_000_000, 'a');
  const after = (bytes: number) => Buffer.alloc(bytes, 'b');
  await inTurn(async (turn) => {
    const record = recorder(turn);
    for (let i = 0; i < 4; i++) assert.equal(record(`grande-${i}.txt`, { base: before, content: after(1_000_000) }), null);
    assert.equal(record('chico.ts'), null);
    assert.deepEqual(record('grande-4.txt', { base: before, content: after(999_999) }), [409, 'edit_too_many_pending']);
    assert.equal(record('grande-4.txt', { base: before, content: after(999_998) }), null);
    assert.deepEqual(record('otro.ts', { content: Buffer.from('x') }), [409, 'edit_too_many_pending']);
  });
  assert.equal(pending(), 6);
  assert.equal((await request('POST', 'changes/discard', { token: (await view()).token })).status, 200);

  for (const first of [0, 100]) {
    await inTurn(async (turn) => {
      const record = recorder(turn);
      for (let i = first; i < first + 100; i++) assert.equal(record(`chico-${i}.ts`), null);
    });
  }
  await inTurn(async (turn) => {
    const record = recorder(turn);
    assert.deepEqual(record('uno-mas.ts'), [409, 'edit_too_many_pending']);
    const seen = stateOf(changes.entries(room.id).get('chico-0.ts'));
    assert.equal(record('chico-0.ts', { seen, content: Buffer.from('y\n') }), null);
  });
  assert.equal(pending(), 200);
});

test('el repo no cambia con cambios pendientes, y sin editor no hay tools de edición', async (t) => {
  const { inTurn, edit, read, request, view, rooms, room, agents, events } = await setUp(t, { 'a.ts': 'a\n' });
  await inTurn((turn) => edit(turn, 'a.ts', 'a', 'b'));
  assert.equal((await request('PUT', 'repo', { path: null })).status, 409);
  assert.equal((await request('POST', 'changes/discard', { token: (await view()).token })).status, 200);
  assert.equal(events('repo_discard').length, 1);
  assert.equal((await request('PUT', 'repo/editor', { agentId: null })).body.editor, null);
  assert.equal(rooms.session(room.id, agents.Ana), null);
  await inTurn(async (turn) => {
    assert.equal((await read(turn, 'a.ts')).revision, undefined);
    await assert.rejects(turn.call('repo_create', { path: 'x.ts', content: 'x', reason: 'x' }));
  });
  assert.equal((await request('PUT', 'repo', { path: null })).body.repo, null);
  assert.equal((await request('PUT', 'repo/editor', { agentId: agents.Ana })).status, 409);
  assert.equal((await request('PUT', 'repo/editor', { agentId: 1 })).status, 400);
});

test('dos salas con el mismo repo no se pisan', async (t) => {
  const started = await setUp(t, { 'a.ts': 'a\n', 'b.ts': 'b\n' });
  const { inTurn, edit, apply, rooms, changes, moderator, root, room, db, onDisk, agents } = started;
  const other = rooms.create('Otra');
  moderator.setRepo(other.id, root);
  rooms.join(other.id, agents.Ana);
  moderator.setEditor(other.id, agents.Ana);
  await inTurn(async (turn) => {
    await edit(turn, 'a.ts', 'a', 'de Pruebas');
    await edit(turn, 'b.ts', 'b', 'de Pruebas');
  });
  db.prepare(
    `INSERT INTO repo_changes SELECT ?, path_key, path, base, ?, authors, reason FROM repo_changes WHERE room_id = ? AND path = 'b.ts'`,
  ).run(other.id, Buffer.from('de Otra\n'), room.id);
  changes.apply(other.id, changes.view(other.id).token);
  assert.match((await apply()).body.message, /b\.ts: cambió en tu carpeta/);
  assert.deepEqual([onDisk('a.ts'), onDisk('b.ts')], ['a\n', 'de Otra\n']);
});

test('destaca los archivos que otras herramientas ejecutan u obedecen', async (t) => {
  const { inTurn, create, view } = await setUp(t);
  const sensitive = ['.claude/settings.json', '.github/workflows/x.yml', 'sub/AGENTS.md', 'sub/package.json', 'x.ps1'];
  await inTurn(async (turn) => {
    for (const path of [...sensitive, 'package.json.ts', 'a.ts']) assert.equal((await create(turn, path)).path, path);
  });
  assert.deepEqual((await view()).files.filter((file) => file.sensitive).map(({ path }) => path), sensitive);
});

const MARK = ' ⟨sin salto de línea al final⟩';

test('el diff muestra un cambio que solo agrega o saca el último salto de línea, y marca con un dato la línea que no lo tiene', () => {
  const same = (text: string, number: number) => ({ kind: 'same', text, number });
  const removed = (text: string) => ({ kind: 'removed', text, number: null });
  const added = (text: string, number: number) => ({ kind: 'added', text, number });
  const unfinished = (line: object) => ({ ...line, unfinished: true });
  assert.deepEqual(diffLines('a', 'a\n'), [unfinished(removed('a')), added('a', 1)]);
  assert.deepEqual(diffLines('a\n', 'a'), [removed('a'), unfinished(added('a', 1))]);
  assert.deepEqual(diffLines('a\nb\n', 'a\nc'), [same('a', 1), removed('b'), unfinished(added('c', 2))]);
  assert.deepEqual(diffLines('b\nb', 'b\nb\n'), [same('b', 1), unfinished(removed('b')), added('b', 2)]);
  assert.deepEqual(diffLines(`a${MARK}\n`, 'a'), [removed(`a${MARK}`), unfinished(added('a', 1))], 'el texto de una línea no se confunde con la marca');
  assert.deepEqual(diffLines('a\r\n', 'a'), [removed('a\r'), unfinished(added('a', 1))]);
  assert.deepEqual(diffLines('a', 'a\r\n'), [unfinished(removed('a')), added('a\r', 1)]);
  assert.deepEqual(diffLines('a\r', 'a\r\n'), [unfinished(removed('a\r')), added('a\r', 1)]);
  assert.deepEqual(diffLines('a \t', 'a \t\n'), [unfinished(removed('a \t')), added('a \t', 1)], 'la línea marcada conserva sus espacios finales');
  assert.deepEqual(diffLines('a \t\n', 'a \t'), [removed('a \t'), unfinished(added('a \t', 1))]);
  for (const [before, after] of [['a\nb', 'a\nc'], ['a\nb\n', 'a\nc\n'], ['', 'a'], ['a', ''], ['', 'a\n'], ['a\n', '']] as const) {
    assert.deepEqual(diffLines(before, after).filter((line) => 'unfinished' in line), [], JSON.stringify([before, after]));
  }
});

test('en dos textos demasiado largos para buscarles coincidencias, todo sale quitado y agregado, y la línea sin salto de línea al final queda marcada y limpia', () => {
  const many = (letter: string) => Array.from({ length: 2001 }, (_, index) => (index === 1000 ? 'igual' : `${letter}${index}`)).join('\n');
  const lines = diffLines(`${many('a')}\n`, many('b'));
  assert.deepEqual(lines.map(({ kind }) => kind), [...Array<string>(2001).fill('removed'), ...Array<string>(2001).fill('added')]);
  assert.deepEqual(lines.at(-1), { kind: 'added', text: 'b2000', number: 2001, unfinished: true });
  assert.deepEqual(lines.filter((line) => 'unfinished' in line || line.text.includes('\n')), [lines.at(-1)]);
});

test('el diff que lee un agente marca la línea que quedó sin salto de línea al final', async (t) => {
  const { inTurn, edit } = await setUp(t, { 'a.txt': 'uno\ndos\n', 'b.txt': 'uno\ndos' });
  await inTurn(async (turn) => {
    await edit(turn, 'a.txt', 'dos\n', 'dos');
    await edit(turn, 'b.txt', 'dos', 'dos\n');
    assert.equal((await turn.call('repo_changes', { path: 'a.txt' })).diff, ` uno\n-dos\n+dos${MARK}`);
    assert.equal((await turn.call('repo_changes', { path: 'b.txt' })).diff, ` uno\n-dos${MARK}\n+dos`);
  });
});
