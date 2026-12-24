import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { PendingChanges } from '../src/shared/types.ts';
import { Changes } from '../src/server/changes.ts';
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
    // Fuera de Windows, Git ignora los hooks que no se pueden ejecutar.
    if (path.includes('hooks/')) chmodSync(join(root, path), 0o755);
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
    assert.match((await turn.call('repo_commit', { message: 'feat: nada' })).error, /No hay cambios pendientes/);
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

test('no escribe nada si el repo no está en condiciones de commitear', async (t) => {
  const { inTurn, edit, commit, onDisk, git, write, root, view } = await setUp(t, { 'a.ts': 'a\n' });
  await inTurn((turn) => edit(turn, 'a.ts', 'a', 'A'));
  const refused = async (pattern: RegExp) => {
    const answer = await commit('fix: a');
    assert.equal(answer.status, 409);
    assert.match(answer.body.message, pattern);
    assert.equal(onDisk('a.ts'), 'a\n');
  };
  assert.match((await commit('  ')).body.message, /El mensaje del commit va sin/);

  write('a.ts', 'preparado\n');
  git('add', 'a.ts');
  write('a.ts', 'a\n');
  await refused(/No se aplicó ni se commiteó nada: ya tenés cambios preparados \(staged\) en a\.ts\./);
  git('reset', '-q');

  writeFileSync(join(root, '.git', 'MERGE_HEAD'), `${git('rev-parse', 'HEAD')}\n`);
  await refused(/un merge a medias/);
  rmSync(join(root, '.git', 'MERGE_HEAD'));

  writeFileSync(join(root, '.git', 'index.lock'), '');
  await refused(/otro programa está usando Git/);
  rmSync(join(root, '.git', 'index.lock'));

  git('checkout', '-q', '--detach');
  await refused(/no estás parado en una rama/);
  git('checkout', '-q', 'main');

  const seen = await view();
  git('commit', '-q', '--allow-empty', '-m', 'mientras revisabas');
  assert.match((await commit('fix: a', seen)).body.message, /la rama cambió desde que revisaste/);
  assert.equal(onDisk('a.ts'), 'a\n');

  assert.equal((await commit('fix: a   \r\n\r\n\r\n\r\nDetalle  ')).status, 200);
  assert.equal(git('log', '-1', '--format=%B'), 'fix: a\n\nDetalle');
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
    { mode: 0o755 },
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
    { mode: 0o755 },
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
