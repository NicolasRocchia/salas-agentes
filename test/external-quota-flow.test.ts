import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { QuotaError } from '../src/server/external-quotas.ts';
import { openHooks, Repos } from '../src/server/repo.ts';
import { sizeOf } from '../src/server/response.ts';
import { onEnd, openRooms, tempDir } from './helpers.ts';

function setup(t: TestContext) {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const dir = realpathSync.native(tempDir(t));
  const state = openRooms(dir);
  onEnd(t, () => state.db.close());
  const { rooms, agents, documents, changes } = state;
  const room = rooms.create('Cupos');
  const { token } = agents.create('Ana');
  const agent = agents.idByToken(token)!;
  rooms.join(room.id, agent);
  const say = () => rooms.postMessage({ roomId: room.id, author: 'human', body: '@Ana seguí' });
  const charge = (resource: 'repo_read' | 'repo_edit' | 'doc_edit', units: number) => rooms.prepareExternalCharge(room.id, agent, resource, units)();
  const patch = (content: string) => {
    const current = documents.view(room.id);
    const revision = current.version ? (documents.read(room.id, 'A') as { revision: string }).revision : undefined;
    return documents.patchAsExternal(agent, { roomId: room.id, section: 'A', content, revision, reason: 'prueba' });
  };
  const repo = join(dir, 'repo');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  writeFileSync(join(repo, 'a.txt'), 'hola\n');
  rooms.setRepo(room.id, repo);
  const repos = new Repos(rooms, changes);
  const read = () => repos.read(rooms.repoAccess(room.id, agent, 'read'), { path: 'a.txt' });
  return { ...state, room, agent, say, charge, patch, repos, read, repo, advance: (ms: number) => { now += ms; } };
}

test('alternar Sin tope conserva saldo; el mensaje humano llena en ambos modos', (t) => {
  const { rooms, room, charge, advance, say } = setup(t);
  charge('repo_edit', 100);
  advance(900_000);
  assert.throws(() => charge('repo_edit', 1), (error: unknown) => error instanceof QuotaError && error.details.frozen === 'limited');
  rooms.setRules(room.id, { unlimited: true });
  assert.throws(() => charge('repo_edit', 1), (error: unknown) => error instanceof QuotaError && error.details.retry_after_ms === 3_000);
  advance(3_000);
  charge('repo_edit', 1);
  rooms.setRules(room.id, { unlimited: false });
  advance(300_000);
  assert.throws(() => charge('repo_edit', 1), QuotaError);
  say();
  charge('repo_edit', 100);
  rooms.setRules(room.id, { unlimited: true });
  say();
  charge('repo_edit', 100);
});

test('pausa, stop y silencio suspenden el reloj aun al salir y volver', (t) => {
  const { rooms, room, agent, charge, advance, say } = setup(t);
  rooms.setRules(room.id, { unlimited: true });
  charge('repo_read', 200_000);
  advance(1_500); // 1.000 bytes acumulados antes de pausar.
  rooms.setPaused(room.id, true);
  advance(300_000);
  charge('repo_read', 1_000); // La pausa no revoca la lectura del saldo restante.
  assert.throws(() => charge('repo_read', 1), (error: unknown) => error instanceof QuotaError && error.details.frozen === 'paused');
  rooms.setMuted(room.id, agent, true);
  rooms.setPaused(room.id, false);
  rooms.leave(room.id, agent, agent);
  advance(300_000);
  rooms.join(room.id, agent);
  assert.throws(() => charge('repo_read', 1), (error: unknown) => error instanceof QuotaError && error.details.frozen === 'muted');
  rooms.setMuted(room.id, agent, false);
  assert.throws(() => charge('repo_read', 1), QuotaError);
  advance(1_500);
  charge('repo_read', 1_000);
  rooms.stop(room.id);
  advance(300_000);
  assert.throws(() => charge('repo_read', 1), (error: unknown) => error instanceof QuotaError && error.details.frozen === 'stopped');
  say(); // Además de reanudar la sala, llena el cupo, como antes.
  charge('repo_read', 200_000);
});

test('el documento sin cambios y los fallos no consumen; el débito precede a los listeners', (t) => {
  const { db, rooms, room, agent, documents, say, patch, advance } = setup(t);
  rooms.setRules(room.id, { unlimited: true });
  say();
  for (let index = 0; index < 9; index++) patch(`v${index}`);
  db.exec("CREATE TRIGGER quota_rollback BEFORE INSERT ON doc_versions BEGIN SELECT RAISE(ABORT, 'fallo simulado'); END");
  assert.throws(() => patch('rechazado'), /fallo simulado/);
  db.exec('DROP TRIGGER quota_rollback');
  assert.throws(() => documents.patchAsExternal(agent, { roomId: room.id, section: 'A', content: 'viejo', revision: 'incorrecta', reason: 'prueba' }), /cambió/);
  let checked = false;
  let reentrantError: unknown;
  const unsubscribe = rooms.subscribe((notice) => {
    if (notice.type !== 'event' || notice.event.type !== 'doc_patch' || checked) return;
    checked = true;
    try { patch('reentrante'); } catch (error) { reentrantError = error; }
  });
  patch('v9');
  unsubscribe();
  assert.equal(checked, true);
  assert.ok(reentrantError instanceof QuotaError);
  assert.equal(documents.view(room.id).version, 10);
  assert.equal(patch('v9').saved, false);
  assert.throws(() => patch('v10'), QuotaError);
  advance(30_000);
  patch('v10');
  assert.equal(documents.view(room.id).version, 11);
});

test('lecturas simultáneas no gastan el mismo saldo y los rechazos repetidos no leen el disco', async (t) => {
  const { read, charge } = setup(t);
  const first = await read();
  const bytes = sizeOf(first);
  charge('repo_read', 200_000 - bytes - 1);
  const concurrent = await Promise.allSettled([read(), read()]);
  assert.equal(concurrent.filter(({ status }) => status === 'fulfilled').length, 1);
  const rejected = concurrent.find(({ status }) => status === 'rejected') as PromiseRejectedResult;
  assert.ok(rejected.reason instanceof QuotaError);
  let opened = 0;
  t.mock.method(openHooks, 'afterOpen', () => { opened++; });
  await assert.rejects(read(), QuotaError);
  await assert.rejects(read(), QuotaError);
  assert.equal(opened, 0);
});

test('saldo casi cero entrega la última lectura y después impide más I/O', async (t) => {
  const { read, charge } = setup(t);
  const bytes = sizeOf(await read());
  charge('repo_read', 200_000 - bytes - 1);
  let opened = 0;
  t.mock.method(openHooks, 'afterOpen', () => { opened++; });
  assert.equal((await read()).content, 'hola\n');
  assert.equal(opened, 1);
  await assert.rejects(read(), QuotaError);
  assert.equal(opened, 1);
});

for (const stopped of [false, true]) {
  test(`el saldo restante permite lecturas chicas y una mayor al saldo (${stopped ? 'detenida' : 'con tope'})`, async (t) => {
    const { rooms, room, agent, repos, repo, charge, read } = setup(t);
    if (stopped) {
      rooms.setRules(room.id, { unlimited: true });
      rooms.stop(room.id);
    }
    writeFileSync(join(repo, 'grande.txt'), 'x'.repeat(34_000));
    charge('repo_read', 170_000);
    assert.equal((await read()).content, 'hola\n');
    const large = await repos.read(rooms.repoAccess(room.id, agent, 'read'), { path: 'grande.txt' });
    assert.equal(large.content.length, 34_000);
    await assert.rejects(read(), QuotaError);
  });
}

test('una lectura tardía consume la cuenta actual después del mensaje humano', async (t) => {
  const { read, charge, say } = setup(t);
  const bytes = sizeOf(await read());
  const opened = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  t.mock.method(openHooks, 'afterOpen', async () => { opened.resolve(); await release.promise; });
  const pending = read();
  try {
    await opened.promise;
    say();
    charge('repo_read', 200_000 - bytes);
  } finally { release.resolve(); }
  await pending;
  await assert.rejects(read(), QuotaError);
});

test('revocar lectura durante el I/O rechaza sin consumir el saldo', async (t) => {
  const { read, rooms, room, agent, charge } = setup(t);
  const opened = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  t.mock.method(openHooks, 'afterOpen', async () => { opened.resolve(); await release.promise; });
  const pending = read();
  try {
    await opened.promise;
    rooms.setReadsRepo(room.id, agent, false);
  } finally { release.resolve(); }
  await assert.rejects(pending, { statusCode: 409, code: 'repo_read_disabled' });
  rooms.setReadsRepo(room.id, agent, true);
  charge('repo_read', 200_000);
});

for (const { unlimited, checkBefore, absent } of [
  { unlimited: false, checkBefore: true, absent: false },
  { unlimited: false, checkBefore: false, absent: false },
  { unlimited: false, checkBefore: false, absent: true },
  { unlimited: true, checkBefore: false, absent: false },
]) {
  test(`al reabrir, documento ${unlimited ? 'lleno sin tope' : 'descontado con tope'} (${checkBefore ? 'antes' : 'después'} del cambio, ${absent ? 'ausente' : 'presente'})`, (t) => {
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    const dir = tempDir(t);
    let state = openRooms(dir);
    onEnd(t, () => state.db.close());
    const room = state.rooms.create('Persistida');
    state.rooms.setRules(room.id, { unlimited });
    const { token } = state.agents.create('Ana');
    const agent = state.agents.idByToken(token)!;
    state.rooms.join(room.id, agent);
    state.rooms.postMessage({ roomId: room.id, author: 'human', body: '@Ana editá' });
    const patch = (section: string) => state.documents.patchAsExternal(agent, { roomId: room.id, section, content: 'a', reason: 'prueba' });
    for (let index = 0; index < 10; index++) patch(`S${index}`);
    if (absent) state.rooms.leave(room.id, agent, agent);
    state.db.close();
    state = openRooms(dir);
    if (unlimited) {
      for (let index = 10; index < 20; index++) patch(`S${index}`);
    } else {
      if (checkBefore) assert.throws(() => patch('Otro'), QuotaError);
      state.rooms.setRules(room.id, { unlimited: true });
      if (absent) state.rooms.join(room.id, agent);
    }
    assert.throws(() => patch('Otro'), QuotaError);
    now = 30_000;
    assert.equal(patch('Otro').saved, true);
  });
}

test('un rollback del repo no cobra y el débito confirmado precede al evento', (t) => {
  const { db, rooms, room, agent, changes, repo, charge, say } = setup(t);
  rooms.setEditor(room.id, agent);
  say();
  charge('repo_edit', 99);
  const edit = (path: string) => changes.record(rooms.repoAccess(room.id, agent, 'edit'), { root: repo, path, base: null, seen: null, content: Buffer.from('a'), reason: 'prueba' });
  db.exec("CREATE TRIGGER quota_rollback BEFORE INSERT ON repo_changes BEGIN SELECT RAISE(ABORT, 'fallo simulado'); END");
  assert.throws(() => edit('b.txt'), /fallo simulado/);
  db.exec('DROP TRIGGER quota_rollback');
  let checked = false;
  let error: unknown;
  const unsubscribe = rooms.subscribe((notice) => {
    if (notice.type !== 'event' || notice.event.type !== 'repo_edit' || checked) return;
    checked = true;
    try { edit('c.txt'); } catch (caught) { error = caught; }
  });
  edit('b.txt');
  unsubscribe();
  assert.equal(checked, true);
  assert.ok(error instanceof QuotaError);
  assert.deepEqual(changes.view(room.id).files.map(({ path }) => path), ['b.txt']);
});
