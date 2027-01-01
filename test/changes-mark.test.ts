import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import { setLanguage, texts } from '../src/shared/texts/index.ts';
import { setUp } from './commit-setup.ts';
import type { FakeTurn } from './moderator-setup.ts';

const ERRORS = texts().errors;
const REPLIES = texts().forAgents.replies;

const revisionOf = async (turn: FakeTurn): Promise<string> => (await turn.call('repo_changes', {})).revision;
const ready = async (turn: FakeTurn, note: string) => turn.call('repo_ready', { ready: true, note, revision: await revisionOf(turn) });
const notReady = (turn: FakeTurn, note: string) => turn.call('repo_ready', { ready: false, note });

test('quien edita dice si los cambios están listos, y vale solo para los que vio', async (t) => {
  const { inTurn, edit, create, rooms, room, events } = await setUp(t, { 'a.ts': 'a\n', 'b.ts': 'b\n' });
  const mark = () => {
    const saved = rooms.find(room.id).changesMark;
    return saved && { state: saved.state, by: saved.by, note: saved.note };
  };
  await inTurn(async (turn) => {
    for (const answer of [await ready(turn, 'Nada'), await notReady(turn, 'Nada')]) assert.equal(answer.error, ERRORS.changes_none);

    await edit(turn, 'a.ts', 'a', 'A');
    assert.equal('ready' in (await turn.call('repo_changes', {})), false);
    assert.equal((await turn.call('repo_ready', { ready: true, note: 'Sin haber mirado' })).error, ERRORS.ready_unseen);
    const seen = await revisionOf(turn);
    await edit(turn, 'b.ts', 'b', 'B');
    assert.equal((await turn.call('repo_ready', { ready: true, note: 'Con lo de antes', revision: seen })).error, ERRORS.ready_unseen);
    assert.match((await turn.call('repo_ready', { ready: true, note: ' \n ', revision: seen })).error, new RegExp(texts().forAgents.missing.note));
    assert.equal(mark(), null);

    assert.deepEqual(await ready(turn, 'Cambia  a\ny b'), { next: REPLIES.markedReady });
    assert.deepEqual(mark(), { state: 'ready', by: 'Ana', note: 'Cambia a y b' });
    assert.equal((await turn.call('repo_changes', {})).ready, true);
    await ready(turn, 'Cambia a y b');
    assert.equal(events('repo_ready').length, 1, 'repetir lo mismo no suma otro aviso');

    const { next, ...saved } = await edit(turn, 'a.ts', 'A', 'AA');
    assert.equal(next, REPLIES.noLongerReady);
    assert.deepEqual(Object.keys(saved), ['path', 'revision']);
    assert.deepEqual(mark(), { state: 'changed', by: 'Ana', note: null });
    assert.equal((await turn.call('repo_changes', {})).ready, false);
    assert.equal('next' in (await create(turn, 'c.ts')), false, 'ya se lo dijo la edición anterior');

    assert.deepEqual(await notReady(turn, 'Falta una revisión'), { next: REPLIES.markedNotReady });
    assert.deepEqual(mark(), { state: 'preparing', by: 'Ana', note: 'Falta una revisión' });
    await notReady(turn, 'Falta una revisión');
    assert.equal(events('repo_ready').length, 3, 'repetir que todavía no están sí avisa: la espera vuelve a empezar');
    await create(turn, 'd.ts');
    assert.equal(mark()!.state, 'preparing', 'seguir editando no cambia que todavía no están');
    await ready(turn, 'Cuatro archivos');
  });
  assert.deepEqual(mark(), { state: 'ready', by: 'Ana', note: 'Cuatro archivos' });
  assert.deepEqual(events('repo_ready').map(({ body }) => body), [
    'Ana marcó los cambios como listos para aplicar: Cambia a y b',
    'Ana avisó que los cambios todavía no están listos: Falta una revisión',
    'Ana avisó que los cambios todavía no están listos: Falta una revisión',
    'Ana marcó los cambios como listos para aplicar: Cuatro archivos',
  ]);
});

test('lo que dijo quien edita se va si pasa a editar otro, si se va de la sala o si no queda nada pendiente', async (t) => {
  const { inTurn, edit, view, request, rooms, room, db, moderator, addAgent } = await setUp(t, { 'a.ts': 'a\n', 'b.ts': 'b\n' });
  const ana = rooms.find(room.id).editor!;
  const state = () => rooms.find(room.id).changesMark?.state ?? null;
  const saved = () => db.prepare('SELECT changes_mark AS mark FROM rooms WHERE id = ?').get(room.id)!.mark;
  const editBoth = (from: string, to: string) =>
    inTurn(async (turn) => {
      for (const path of ['a.ts', 'b.ts']) await edit(turn, path, `${path[0]}${from}`, `${path[0]}${to}`);
      await ready(turn, 'Los dos');
    });
  await editBoth('', '1');
  assert.equal(state(), 'ready');

  moderator.setEditor(room.id, addAgent('Beto', undefined, 'codex'));
  assert.deepEqual([state(), saved()], [null, null]);
  moderator.setEditor(room.id, ana);
  assert.equal(state(), null, 'al volver a elegirlo no reaparece');

  await inTurn((turn) => ready(turn, 'Los dos'));
  rooms.leave(room.id, ana, ana);
  assert.deepEqual([state(), saved()], [null, null]);
  rooms.join(room.id, ana);
  moderator.setEditor(room.id, ana);
  await inTurn((turn) => ready(turn, 'Los dos'));
  assert.equal(state(), 'ready');

  const discard = async (path?: string) => assert.equal((await request('POST', 'changes/discard', { token: (await view()).token, ...(path && { path }) })).status, 200);
  await discard('a.ts');
  assert.equal(state(), 'changed');
  await discard();
  assert.deepEqual([state(), saved()], [null, null]);

  await editBoth('', '2');
  assert.equal((await request('POST', 'changes/apply', { token: (await view()).token })).status, 200);
  assert.deepEqual([state(), saved()], [null, null]);
  await inTurn((turn) => edit(turn, 'a.ts', 'a2', 'a3'));
  assert.equal(state(), null);
});

test('con más archivos de los que entran en una respuesta, la lista sigue, y la revision llega con el final', async (t) => {
  const { inTurn, edit, room, db } = await setUp(t, { 'a.ts': 'a\n' });
  const paths = Array.from({ length: 120 }, (_, index) => `src/${String(index).padStart(3, '0')}.ts`);
  const add = db.prepare(`INSERT INTO repo_changes (room_id, path_key, path, content, authors, reason) VALUES (?, ?, ?, x'61', '[]', 'porque sí')`);
  for (const path of paths) add.run(room.id, path, path);
  await inTurn(async (turn) => {
    const parts = [await turn.call('repo_changes', {})];
    for (let cursor; (cursor = parts.at(-1)!.next_cursor); ) parts.push(await turn.call('repo_changes', { cursor }));
    assert.deepEqual(parts.flatMap(({ files }) => files.map(({ path }: { path: string }) => path)), paths);
    assert.deepEqual(parts.map(({ files, more, revision }) => [files.length, more, revision !== undefined]), [[50, 70, false], [50, 20, false], [20, 0, true]]);
    assert.deepEqual(await turn.call('repo_ready', { ready: true, note: 'Los 120', revision: parts[2]!.revision }), { next: REPLIES.markedReady });

    await edit(turn, 'a.ts', 'a', 'A');
    assert.equal((await turn.call('repo_changes', { cursor: parts[0]!.next_cursor })).error, ERRORS.changes_list_moved);
    assert.equal((await turn.call('repo_changes', { cursor: '50' })).error, ERRORS.repo_cursor_invalid);
  });
});

test('mientras no están listos, cada edición corre la hora desde la que se cuenta', async (t) => {
  const { inTurn, edit, rooms, room } = await setUp(t, { 'a.ts': 'a\n' });
  const at = () => rooms.find(room.id).changesMark!.at;
  await inTurn(async (turn) => {
    await edit(turn, 'a.ts', 'a', 'A');
    await notReady(turn, 'Falta el resto');
    const first = at();
    await wait(5);
    await turn.call('repo_changes', {});
    assert.equal(at(), first);
    await edit(turn, 'a.ts', 'A', 'AA');
    assert.ok(at() > first);
  });
});

test('con la instalación en inglés, lo que dice quien edita queda escrito en inglés', async (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const { inTurn, edit, events } = await setUp(t, { 'a.ts': 'a\n' });
  await inTurn(async (turn) => {
    await edit(turn, 'a.ts', 'a', 'A');
    await notReady(turn, 'A review is missing');
    await ready(turn, 'Changes a');
  });
  assert.deepEqual(events('repo_ready').map(({ body }) => body), [
    "Ana said the changes aren't ready yet: A review is missing",
    'Ana marked the changes as ready to apply: Changes a',
  ]);
});
