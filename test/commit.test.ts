import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { PendingChanges } from '../src/shared/types.ts';
import { Changes } from '../src/server/changes.ts';
import { texts } from '../src/shared/texts/index.ts';
import { tempDir } from './helpers.ts';
import { setUp as setUpRoom, type FakeTurn, type Json } from './moderator-setup.ts';

const CONFIG = ['-c', 'user.name=Persona', '-c', 'user.email=persona@example.com', '-c', 'commit.gpgsign=false'];

async function setUp(t: TestContext, files: Record<string, string>) {
  const started = await setUpRoom(t);
  const { app, host, origin, room, adapter, moderator, rooms, say, ended, events } = started;
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const git = (...args: string[]) => execFileSync('git', [...CONFIG, '-C', root, ...args], { encoding: 'utf8' }).trim();
  mkdirSync(root);
  for (const [path, content] of Object.entries(files)) write(path, content);
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  for (const setting of ['user.name=Persona', 'user.email=persona@example.com', 'commit.gpgsign=false', 'core.autocrlf=false']) {
    git('config', ...setting.split('='));
  }
  git('config', 'core.hooksPath', join(root, '.git', 'hooks'));
  git('add', '-A');
  git('commit', '-q', '-m', 'inicial');
  const ana = started.addAgent('Ana');
  moderator.setRepo(room.id, root);
  moderator.setEditor(room.id, ana);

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
  const create = (turn: FakeTurn, path: string, content = 'x\n') =>
    turn.call('repo_create', { path, content, reason: 'prueba' });
  const remove = async (turn: FakeTurn, path: string) =>
    turn.call('repo_delete', { path, revision: (await turn.call('repo_read', { path })).revision, reason: 'prueba' });
  const request = async (method: 'GET' | 'POST', path: string, payload?: object) => {
    const url = `/api/rooms/${room.id}/${path}`;
    const response = await app.inject({ method, url, headers: { host, origin }, ...(payload && { payload }) });
    return { status: response.statusCode, body: response.json() as Json };
  };
  const view = async () => (await request('GET', 'changes')).body as PendingChanges;
  const commit = async (message: string, seen?: PendingChanges) => {
    const { token, head } = seen ?? (await view());
    return request('POST', 'changes/commit', { token, head, message });
  };
  const onDisk = (path: string) => readFileSync(join(root, path), 'utf8');
  const committed = () => git('show', '--name-status', '--format=%an|%B', 'HEAD').split('\n').filter(Boolean);
  const proposal = () => rooms.find(room.id).proposal;
  return { ...started, root, write, git, inTurn, edit, create, remove, request, view, commit, onDisk, committed, proposal };
}

test('el editor propone el mensaje y la persona commitea solo esos archivos', async (t) => {
  const { inTurn, edit, create, remove, commit, committed, proposal, git, write, events, rooms, room, adapter } = await setUp(t, {
    'a.ts': 'a\n',
    'b.ts': 'b\n',
    'c.ts': 'c\n',
    'otro.ts': 'otro\n',
  });
  write('otro.ts', 'preparado\n');
  git('add', 'otro.ts');
  write('suelto.txt', 'sin seguimiento\n');

  await inTurn(async (turn) => {
    assert.equal((await turn.call('repo_commit', { message: 'feat: nada' })).error, texts().errors.commit_request_no_changes);
    await edit(turn, 'a.ts', 'a', 'A');
    assert.match((await turn.call('repo_commit', { message: 'feat: primera' })).next, /Propuesta guardada/);
    await create(turn, 'nuevo/d.ts', 'd\n');
    await remove(turn, 'c.ts');
  });
  assert.equal(proposal(), null);
  assert.match(events('commit_request')[0]!.body!, /feat: primera/);

  await inTurn(async (turn) => {
    assert.match((await turn.call('repo_commit', { message: 'invisible​' })).error, /caracteres invisibles/);
    await turn.call('repo_commit', { message: 'feat: cambia a\n\nCon detalle.' });
  });
  assert.deepEqual(proposal(), { message: 'feat: cambia a\n\nCon detalle.', by: 'Ana' });
  assert.match(adapter.turns[1]!.request.prompt, /proponé el mensaje del commit con repo_commit/);

  const done = await commit(proposal()!.message);
  assert.deepEqual([done.status, done.body.files], [200, []]);
  assert.deepEqual(committed(), ['Persona|feat: cambia a', 'Con detalle.', 'M\ta.ts', 'D\tc.ts', 'A\tnuevo/d.ts']);
  assert.equal(git('status', '--porcelain'), 'M  otro.ts\n?? suelto.txt');
  assert.match(events('repo_apply')[0]!.body!, /en la carpeta del repo\.$/);
  assert.match(events('repo_commit')[0]!.body!, /^Se commiteó [0-9a-f]{7}: “feat: cambia a”\. Le toca a Ana\.$/);
  assert.deepEqual([rooms.find(room.id).pendingChanges, proposal()], [0, null]);
});

const NOTHING = 'No se aplicó ni se commiteó nada: ';
const STALE = { status: 409, body: { message: 'Los cambios ya no son los que estabas viendo. Revisalos de nuevo.', code: 'changes_stale' } };

test('cada motivo por el que no se puede commitear llega con su código, y gana el que se mira primero', async (t) => {
  const { inTurn, edit, view, commit, git, write, root, db, room, events } = await setUp(t, { 'a.ts': 'a\n', 'b.ts': 'b\n', 'c.ts': 'c\n' });
  await inTurn(async (turn) => {
    await edit(turn, 'a.ts', 'a', 'A');
    await edit(turn, 'b.ts', 'b', 'B');
  });
  const seen = await view();
  const inGit = (...parts: string[]) => join(root, '.git', ...parts);
  const TABLES = ['repo_changes', 'repo_publications', 'repo_commits'];
  const TOLD = ['repo_apply', 'repo_commit', 'repo_discard', 'notice'];
  const folder = () => readdirSync(root).filter((name) => name !== '.git').sort().map((name) => [name, readFileSync(join(root, name), 'utf8')]);
  const kept = (name: string) => (existsSync(inGit(name)) ? readFileSync(inGit(name), 'latin1') : null);
  const rowsIn = (table: string) => db.prepare(`SELECT * FROM ${table} WHERE room_id = ? ORDER BY rowid`).all(room.id);
  // Lo que un rechazo no puede haber tocado, mirado sin Git: a esta altura el repo puede no estar para responder.
  const state = () => [folder(), ['HEAD', 'refs/heads/main', 'index'].map(kept), TABLES.map(rowsIn), TOLD.map((type) => events(type).map(({ body }) => body))];
  const refused = async (code: string, message: string, values?: Json) => {
    const before = state();
    assert.deepEqual(await commit('fix: a', seen), { status: 409, body: { message, code, ...(values && { values }) } }, code);
    assert.deepEqual(state(), before, code);
  };

  // Cada paso suma un obstáculo que se mira antes que los anteriores, que siguen ahí.
  write('a.ts', 'mío\n');
  await refused('apply_conflicts', 'No se aplicó nada. Hay archivos con conflictos: a.ts: cambió en tu carpeta.', {
    count: 1,
    files: [{ message: 'a.ts: cambió en tu carpeta', code: 'conflict_in_file', values: { path: 'a.ts', reason: { message: 'cambió en tu carpeta', code: 'conflict_changed' } } }],
  });

  git('commit', '-q', '--allow-empty', '-m', 'mientras revisabas');
  await refused('commit_branch_changed', `${NOTHING}la rama cambió desde que revisaste. Revisá los cambios de nuevo.`);

  write('b.ts', 'preparado\n');
  write('c.ts', 'sin cambios pendientes\n');
  git('add', '-A');
  await refused('commit_staged', `${NOTHING}ya tenés cambios preparados (staged) en a.ts, b.ts. Commitealos o sacalos del index primero.`, { paths: 'a.ts, b.ts' });

  // Lo que deja un merge con conflictos, sin el merge a medias: ese se mira antes.
  const blob = git('rev-parse', 'HEAD:c.ts');
  const unmerged = [`0 ${'0'.repeat(40)}\tc.ts`, ...[1, 2, 3].map((stage) => `100644 ${blob} ${stage}\tc.ts`)];
  execFileSync('git', ['-C', root, 'update-index', '--index-info'], { input: `${unmerged.join('\n')}\n` });
  await refused('commit_unresolved', `${NOTHING}hay archivos con conflictos sin resolver.`);

  git('config', 'core.sparseCheckout', 'true');
  await refused('commit_sparse_checkout', `${NOTHING}el repo usa sparse checkout.`);

  git('symbolic-ref', 'HEAD', 'refs/heads/vacia');
  await refused('commit_no_commits', `${NOTHING}el repo todavía no tiene commits. Hacé el primero vos.`);

  // Un HEAD suelto que apunta a un commit que no existe: no hay rama y tampoco commits.
  writeFileSync(inGit('HEAD'), `${'1'.repeat(40)}\n`);
  await refused('commit_no_branch', `${NOTHING}no estás parado en una rama.`);

  writeFileSync(inGit('index.lock'), '');
  await refused('commit_git_busy', `${NOTHING}otro programa está usando Git en ese repo. Esperá a que termine; si no hay ninguno, quedó un index.lock de una caída.`);

  const unfinished = [
    ['BISECT_LOG', 'commit_unfinished_bisect', 'un bisect'],
    ['sequencer', 'commit_unfinished_sequence', 'una secuencia de commits'],
    ['rebase-apply', 'commit_unfinished_rebase', 'un rebase'],
    ['rebase-merge', 'commit_unfinished_rebase', 'un rebase'],
    ['REVERT_HEAD', 'commit_unfinished_revert', 'un revert'],
    ['CHERRY_PICK_HEAD', 'commit_unfinished_cherry_pick', 'un cherry-pick'],
    ['MERGE_HEAD', 'commit_unfinished_merge', 'un merge'],
  ] as const;
  for (const [name, code, what] of unfinished) {
    // Las dos marcas de un rebase dicen lo mismo: cada una tiene que alcanzar sola. Después siguen las dos.
    const other = name === 'rebase-merge' ? inGit('rebase-apply') : null;
    if (other) rmSync(other);
    writeFileSync(inGit(name), '');
    await refused(code, `${NOTHING}el repo tiene ${what} a medias. Terminalo o cancelalo primero.`);
    if (other) writeFileSync(other, '');
  }

  assert.deepEqual(await commit('fix: a', { ...seen, token: 'otro' }), STALE);
  assert.deepEqual(await commit('  ', { ...seen, token: 'otro' }), {
    status: 409,
    body: {
      message: 'El mensaje del commit va sin caracteres invisibles ni espacios especiales, y con hasta 2000 caracteres.',
      code: 'commit_message_invalid',
      values: { max: 2000 },
    },
  });

  for (const name of ['index.lock', ...unfinished.map(([name]) => name)]) rmSync(inGit(name));
  git('symbolic-ref', 'HEAD', 'refs/heads/main');
  git('config', '--unset', 'core.sparseCheckout');
  git('reset', '-q', '--hard');

  // Sin poder leer lo preparado no se sabe si hay algo sin resolver: lo dice recién al mirar lo preparado, después del sparse checkout.
  const index = readFileSync(inGit('index'));
  writeFileSync(inGit('index'), 'roto');
  git('config', 'core.sparseCheckout', 'true');
  await refused('commit_sparse_checkout', `${NOTHING}el repo usa sparse checkout.`);
  git('config', '--unset', 'core.sparseCheckout');
  await refused('commit_staged_unreadable', `${NOTHING}no se pudo leer lo que tenés preparado para commitear.`);
  writeFileSync(inGit('index'), index);

  const aside = join(dirname(root), 'git-aparte');
  renameSync(inGit(), aside);
  await refused('commit_repo_unreadable', `${NOTHING}no se pudo leer el repo.`);
  renameSync(aside, inGit());

  assert.equal((await commit('fix: a   \r\n\r\n\r\n\r\nDetalle  ')).status, 200);
  assert.equal(git('log', '-1', '--format=%B'), 'fix: a\n\nDetalle');
  assert.deepEqual(folder(), [['a.ts', 'A\n'], ['b.ts', 'B\n'], ['c.ts', 'c\n']]);
  assert.deepEqual([...TABLES.map((table) => rowsIn(table).length), ...TOLD.map((type) => events(type).length)], [0, 0, 0, 1, 1, 0, 0]);
});

test('con una ronda a ciegas abierta no se commitea, pero se puede descartar y aplicar', async (t) => {
  const { inTurn, edit, request, view, commit, adapter, addAgent, ended, events, rooms, room, root, onDisk } = await setUp(t, { 'a.ts': 'a\n', 'b.ts': 'b\n' });
  addAgent('Beto');
  await inTurn(async (turn) => {
    await edit(turn, 'a.ts', 'a', 'A');
    await edit(turn, 'b.ts', 'b', 'B');
  });
  // Uno responde y el otro falla: la ronda queda abierta, a la espera del reintento, sin ningún turno en curso.
  adapter.scripts.push(async (turn) => void (await turn.say('respuesta')), async () => ({ ok: false, error: 'sin conexión', exitCode: 1 }));
  const turns = events('turn_end').length;
  assert.equal((await request('POST', 'messages', { body: 'opinen', clientId: 'ronda', blind: true })).status, 201);
  await ended(turns + 2);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual([rooms.find(room.id).turn, Object.values(rooms.find(room.id).blind ?? {}).sort()], [null, ['answered', 'failed']]);

  const seen = await view();
  const blind = { status: 409, body: { message: 'Primero tiene que terminar la ronda a ciegas.', code: 'blind_round_running' } };
  assert.deepEqual(await commit('fix: a', seen), blind);
  writeFileSync(join(root, '.git', 'MERGE_HEAD'), '');
  assert.deepEqual(await commit('fix: a', seen), blind, 'la ronda se mira antes que el repo');
  assert.deepEqual(await commit('fix: a', { ...seen, token: 'otro' }), STALE, 'y después que los cambios');
  rmSync(join(root, '.git', 'MERGE_HEAD'));
  assert.deepEqual([onDisk('a.ts'), onDisk('b.ts'), events('repo_apply').length, events('repo_commit').length], ['a\n', 'b\n', 0, 0]);

  const left = await request('POST', 'changes/discard', { token: seen.token, path: 'b.ts' });
  assert.deepEqual([left.status, (left.body as PendingChanges).files.map(({ path }) => path)], [200, ['a.ts']]);
  const applied = await request('POST', 'changes/apply', { token: left.body.token });
  assert.deepEqual([applied.status, applied.body.files, onDisk('a.ts'), onDisk('b.ts')], [200, [], 'A\n', 'b\n']);
});

test('si aplicar falla y tampoco se puede deshacer, lo dice con su código y queda todo para terminar al reabrir', async (t) => {
  const { inTurn, edit, request, view, commit, onDisk, root, db, room, rooms, events } = await setUp(t, { 'src/a.ts': 'a\n' });
  await inTurn((turn) => edit(turn, 'src/a.ts', 'a', 'A'));
  const seen = await view();
  const notices = events('notice').length;
  const rowsIn = (table: string) => db.prepare(`SELECT COUNT(*) AS total FROM ${table} WHERE room_id = ?`).get(room.id)!.total;
  const left = () => [rowsIn('repo_publications'), rowsIn('repo_commits'), events('notice').length - notices, readdirSync(join(root, 'src')).length];
  const notUndone = { status: 409, body: { message: 'No se pudieron aplicar los cambios ni deshacerlos del todo. Mirá el aviso en el chat.', code: 'apply_not_undone' } };
  // Sin permiso para mover ni borrar lo que hay en la carpeta, el archivo nuevo se escribe pero no entra en su lugar, y después tampoco se lo puede quitar.
  const access = (...change: string[]) => execFileSync('icacls', [join(root, 'src'), ...change], { stdio: 'ignore' });
  t.mock.method(console, 'error', () => {});
  access('/deny', '*S-1-1-0:(OI)(CI)(DE,DC)');
  try {
    assert.deepEqual(await request('POST', 'changes/apply', { token: seen.token }), notUndone);
    assert.deepEqual(left(), [1, 0, 1, 2]);
    assert.deepEqual(await commit('fix: a', seen), notUndone);
    assert.deepEqual(left(), [2, 0, 2, 3]);
  } finally {
    access('/remove:d', '*S-1-1-0');
  }
  const told = () => events('notice').slice(notices).map(({ body }) => body!);
  for (const notice of told()) {
    assert.match(notice, /^No pude terminar de ordenar .+\. Puede haber archivos terminados en \.salas-[0-9a-f]{8}\.old con la versión anterior: no los borres\. Se reintenta al reabrir la app\.$/);
  }
  assert.deepEqual([onDisk('src/a.ts'), (await view()).files.length, events('repo_apply').length, events('repo_commit').length], ['a\n', 1, 0, 0]);

  new Changes(db, rooms).recover();
  assert.deepEqual([left(), onDisk('src/a.ts'), (await view()).files.length], [[0, 0, 4, 1], 'a\n', 1]);
  assert.deepEqual(told().slice(2), Array(2).fill('La app se cerró mientras aplicaba cambios del repo. Los deshizo y siguen pendientes en la pestaña Cambios.'));
});

test('un renombre preparado no deja recrear el archivo de origen dentro del commit', async (t) => {
  const { inTurn, create, commit, git, root } = await setUp(t, { 'a.ts': 'a\n' });
  git('mv', 'a.ts', 'b.ts');
  await inTurn((turn) => create(turn, 'a.ts', 'otra\n'));
  assert.match((await commit('feat: recrea a')).body.message, /cambios preparados \(staged\) en a\.ts\./);
  assert.ok(!existsSync(join(root, 'a.ts')));
});

test('los hooks usan sus propios comandos de Git sin que la app les cambie los patrones', async (t) => {
  const { inTurn, edit, commit, git, root } = await setUp(t, { 'a.ts': 'a\n' });
  writeFileSync(
    join(root, '.git', 'hooks', 'pre-commit'),
    '#!/bin/sh\ngit diff --cached --name-only -- "*.ts" > "$(git rev-parse --absolute-git-dir)/visto.txt"\n',
  );
  await inTurn((turn) => edit(turn, 'a.ts', 'a', 'A'));
  assert.equal((await commit('fix: a')).status, 200);
  assert.equal(git('log', '-1', '--format=%s'), 'fix: a');
  assert.equal(readFileSync(join(root, '.git', 'visto.txt'), 'utf8').trim(), 'a.ts');
});

test('una ruta con corchetes no arrastra a otros archivos', async (t) => {
  const { inTurn, edit, commit, committed, write, git } = await setUp(t, { 'src/[ab].ts': 'x\n', 'src/a.ts': 'a\n' });
  write('src/a.ts', 'mío, sin commitear\n');
  await inTurn((turn) => edit(turn, 'src/[ab].ts', 'x', 'X'));
  assert.equal((await commit('fix: corchetes')).status, 200);
  assert.deepEqual(committed(), ['Persona|fix: corchetes', 'M\tsrc/[ab].ts']);
  assert.equal(git('status', '--porcelain'), 'M src/a.ts');
});

test('la revisión muestra lo que el commit se llevaría además del cambio del agente', async (t) => {
  const { inTurn, edit, create, remove, view, commit, committed, write, root, git } = await setUp(t, {
    'a.ts': 'uno\ndos\n',
    'limpio.ts': 'l\n',
    'borrado.ts': 'estaba\n',
    'tocado.ts': 't\n',
  });
  write('a.ts', 'uno\ndos\nmío\n');
  write('suelto.ts', 's\n');
  write('descartable.ts', 'd\n');
  write('tocado.ts', 't\nmío\n');
  rmSync(join(root, 'borrado.ts'));
  await inTurn(async (turn) => {
    await edit(turn, 'a.ts', 'uno', 'UNO');
    await edit(turn, 'limpio.ts', 'l', 'L');
    await edit(turn, 'suelto.ts', 's', 'S');
    await create(turn, 'borrado.ts', 'vuelve\n');
    await remove(turn, 'descartable.ts');
    await remove(turn, 'tocado.ts');
  });
  const seen = await view();
  assert.equal(seen.head, git('rev-parse', 'HEAD'));
  assert.deepEqual(seen.files.map(({ path, before, committed }) => [path, before, committed]), [
    ['a.ts', 'uno\ndos\nmío\n', 'uno\ndos\n'],
    ['borrado.ts', '', 'estaba\n'],
    ['descartable.ts', 'd\n', null],
    ['limpio.ts', 'l\n', null],
    ['suelto.ts', 's\n', ''],
    ['tocado.ts', 't\nmío\n', 't\n'],
  ]);
  assert.equal((await commit('feat: todo')).status, 200);
  assert.deepEqual(committed(), ['Persona|feat: todo', 'M\ta.ts', 'M\tborrado.ts', 'M\tlimpio.ts', 'A\tsuelto.ts', 'D\ttocado.ts']);
});

test('si un hook rechaza el commit, los cambios quedan aplicados y el motivo va al chat', async (t) => {
  const { inTurn, edit, create, commit, onDisk, git, root, events } = await setUp(t, { 'a.ts': 'a\n' });
  process.env.SALAS_CLAVE_DE_PRUEBA = 'secreta';
  t.after(() => delete process.env.SALAS_CLAVE_DE_PRUEBA);
  writeFileSync(
    join(root, '.git', 'hooks', 'pre-commit'),
    '#!/bin/sh\necho "clave=[$SALAS_CLAVE_DE_PRUEBA]" > "$(git rev-parse --absolute-git-dir)/visto.txt"\necho "el lint no pasa"\nexit 1\n',
  );
  const before = git('rev-parse', 'HEAD');
  await inTurn(async (turn) => {
    await edit(turn, 'a.ts', 'a', 'A');
    await create(turn, 'nuevo.ts', 'n\n');
  });
  const answer = await commit('feat: con hook');
  assert.deepEqual([answer.status, answer.body.files], [200, []]);
  assert.deepEqual([onDisk('a.ts'), onDisk('nuevo.ts'), git('rev-parse', 'HEAD')], ['A\n', 'n\n', before]);
  assert.equal(git('status', '--porcelain'), 'M a.ts\n?? nuevo.ts');
  assert.match(events('notice').at(-1)!.body!, /No se commiteó\. Los cambios quedaron aplicados.*El mensaje era: “feat: con hook”\..*el lint no pasa/);
  assert.equal(events('repo_commit').length, 0);
  assert.equal(readFileSync(join(root, '.git', 'visto.txt'), 'utf8').trim(), 'clave=[]');
});

test('al reabrir, dice qué pasó con un commit interrumpido', async (t) => {
  const { db, rooms, room, git, write, events } = await setUp(t, { 'a.ts': 'a\n' });
  const head = git('rev-parse', 'HEAD');
  const insert = () => db.prepare('INSERT INTO repo_commits VALUES (?, ?, ?, ?, ?)').run('abcd1234', room.id, rooms.find(room.id).repo, head, 'feat: a medias');
  insert();
  new Changes(db, rooms).recover();
  assert.match(events('notice').at(-1)!.body!, /No se commiteó\. La app se cerró mientras commiteaba/);

  insert();
  write('a.ts', 'A\n');
  git('commit', '-q', '-am', 'feat: a medias');
  new Changes(db, rooms).recover();
  assert.match(events('repo_commit')[0]!.body!, /“feat: a medias”\.$/);

  insert();
  write('a.ts', 'otra\n');
  git('commit', '-q', '-am', 'revierte feat: a medias');
  new Changes(db, rooms).recover();
  assert.match(events('notice').at(-1)!.body!, /No pude confirmar si el commit se hizo.*El mensaje era: “feat: a medias”\./);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM repo_commits').get()!.total, 0);
  assert.ok(existsSync(join(rooms.find(room.id).repo!, 'a.ts')));
});

test('aplicar le da la palabra solo al editor, sin abrir una ronda', async (t) => {
  const { inTurn, edit, view, request, events, ended, adapter, addAgent, moderator, rooms, room } = await setUp(t, { 'a.txt': 'uno\n' });
  addAgent('Beto');
  await inTurn((turn) => edit(turn, 'a.txt', 'uno', 'dos'));
  moderator.setRules(room.id, { responders: 'all' }, 'window');
  const { roundMessages } = rooms.find(room.id);
  const { token } = await view();
  assert.equal((await request('POST', 'changes/apply', { token })).status, 200);
  await ended(2);
  assert.match(events('repo_apply')[0]!.body!, /sin commitear\. Le toca a Ana\.$/);
  const ana = rooms.find(room.id).editor!;
  assert.deepEqual(events('turn_start').map(({ turn }) => turn!.agentId), [ana, ana]);
  assert.match(adapter.turns.at(-1)!.request.prompt, /Se aplicaron los cambios/);
  assert.equal(rooms.find(room.id).roundMessages, roundMessages + 1);

  assert.equal((await request('POST', 'changes/apply', { token })).status, 409);
  assert.equal(events('repo_apply').length, 1);
  assert.equal(adapter.turns.length, 2);
});

test('al commitear, el editor se entera una sola vez y ya sabe cómo terminó', async (t) => {
  const { inTurn, edit, commit, events, ended, adapter, write } = await setUp(t, { 'a.txt': 'uno\n' });
  await inTurn((turn) => edit(turn, 'a.txt', 'uno', 'dos'));
  assert.equal((await commit('feat: sale bien')).status, 200);
  await ended(2);
  assert.match(adapter.turns.at(-1)!.request.prompt, /Se commiteó [0-9a-f]{7}/);
  assert.deepEqual([events('repo_apply')[0]!.called, events('repo_commit')[0]!.called.length], [[], 1]);

  write('.git/hooks/pre-commit', '#!/bin/sh\necho "no pasa"\nexit 1\n');
  await inTurn((turn) => edit(turn, 'a.txt', 'dos', 'tres'));
  assert.equal((await commit('feat: falla')).status, 200);
  await ended(4);
  assert.match(adapter.turns.at(-1)!.request.prompt, /No se commiteó/);
  assert.match(events('notice').at(-1)!.body!, /no pasa.*Le toca a Ana\.$/);
  assert.equal(adapter.turns.length, 4);
});

test('aplicar no reanuda una sala en pausa, detenida, en el tope ni con el editor en silencio', async (t) => {
  const { inTurn, edit, view, request, events, ended, adapter, moderator, rooms, room } = await setUp(t, { 'a.txt': '0\n' });
  const ana = rooms.find(room.id).editor!;
  const applyChange = async (from: string, to: string, prepare: () => void) => {
    await inTurn((turn) => edit(turn, 'a.txt', from, to));
    prepare();
    const { token } = await view();
    const turns = adapter.turns.length;
    assert.equal((await request('POST', 'changes/apply', { token })).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(adapter.turns.length, turns);
    return events('repo_apply').at(-1)!;
  };

  const stopped = await applyChange('0', '1', () => moderator.stop(room.id));
  assert.deepEqual([stopped.called, rooms.find(room.id).status], [[], 'stopped']);
  assert.match(stopped.body!, /Para que Ana siga, escribile\.$/);

  const muted = await applyChange('1', '2', () => moderator.setMuted(room.id, ana, true));
  assert.deepEqual(muted.called, []);
  assert.match(muted.body!, /Ana está en silencio\.$/);
  moderator.setMuted(room.id, ana, false);

  const { rules } = rooms.find(room.id);
  const full = await applyChange('2', '3', () => moderator.setRules(room.id, { maxAgentMessagesPerRound: 1 }, 'window'));
  assert.deepEqual(full.called, []);
  assert.match(full.body!, /Para que Ana siga, escribile\.$/);
  moderator.setRules(room.id, rules, 'window');

  const done = events('turn_end').length;
  const paused = await applyChange('3', '4', () => rooms.setPaused(room.id, true));
  assert.deepEqual(paused.called, [ana]);
  assert.match(paused.body!, /Ana sigue cuando reanudes la sala\.$/);
  moderator.resume(room.id);
  await ended(done + 2);
});
