import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { asRecordNotice } from '../src/shared/recordNotice.ts';
import { setLanguage, type InstallLanguage } from '../src/shared/texts/index.ts';
import type { EventType } from '../src/shared/types.ts';
import { onEnd, openRooms, tempDir } from './helpers.ts';
import { setUp } from './moderator-setup.ts';
import { noReplyNote, passNote } from './stored-notes.ts';

test('un aviso se reconoce por su código, en su tipo de evento y con todos sus valores', () => {
  assert.deepEqual(asRecordNotice('turn_end', { code: 'turn_passed', name: 'Ana' }), { code: 'turn_passed', name: 'Ana' });
  assert.deepEqual(asRecordNotice('turn_end', { code: 'turn_unanswered', name: 'Ana' }), { code: 'turn_unanswered', name: 'Ana' });
  assert.deepEqual(asRecordNotice('commit_request', { code: 'commit_requested', name: 'Ana', message: 'feat: a\n\nDetalle.' }), {
    code: 'commit_requested',
    name: 'Ana',
    message: 'feat: a\n\nDetalle.',
  });
});

test('lo que no se reconoce se descarta, y de un código conocido quedan solo sus valores', () => {
  const refused: [EventType, unknown][] = [
    ['turn_end', undefined],
    ['turn_end', null],
    ['turn_end', 'turn_passed'],
    ['turn_end', ['turn_passed']],
    ['turn_end', {}],
    ['turn_end', { code: 7, name: 'Ana' }],
    ['turn_end', { code: 'turn_renamed', name: 'Ana' }],
    ['turn_end', { code: 'toString', name: 'Ana' }],
    ['turn_end', { code: 'turn_passed' }],
    ['turn_end', { code: 'turn_passed', name: 7 }],
    ['turn_end', { code: 'turn_passed', name: '' }],
    ['commit_request', { code: 'commit_requested', name: 'Ana' }],
    ['commit_request', { code: 'commit_requested', name: 'Ana', message: '' }],
    ['commit_request', { code: 'turn_passed', name: 'Ana' }],
    ['turn_end', { code: 'commit_requested', name: 'Ana', message: 'feat: a' }],
    ['message', { code: 'turn_passed', name: 'Ana' }],
  ];
  for (const [type, raw] of refused) assert.equal(asRecordNotice(type, raw), undefined, `${type}: ${JSON.stringify(raw)}`);
  assert.deepEqual(asRecordNotice('turn_end', { code: 'turn_passed', name: 'Ana', message: 'de más', other: 1 }), { code: 'turn_passed', name: 'Ana' });
});

test('el pase y el turno sin respuesta guardan su dato solo cuando dejan su aviso', async (t) => {
  const { rooms, room, adapter, addAgent, say, events, ended } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  adapter.scripts.push(async (turn) => {
    await turn.call('pass', {});
    return { ok: false, error: 'se cayó', exitCode: 1 };
  });
  say('@Ana primera');
  await ended(1);
  adapter.scripts.push(async () => {});
  say('@Ana segunda');
  await ended(2);
  adapter.scripts.push(async (turn) => void (await turn.call('doc_patch', { section: 'A', content: 'a', reason: 'r' })));
  say('@Ana tercera');
  await ended(3);
  rooms.setRules(room.id, { responders: 'all' });
  adapter.scripts.push(async (turn) => void (await turn.say('listo')));
  adapter.scripts.push(async (turn) => void (await turn.call('pass', {})));
  say('@Ana cuarta');
  await ended(5);
  assert.equal(rooms.find(room.id).documentVersion, 1);
  assert.deepEqual(
    events('turn_end').map(({ body, notice }) => ({ body, notice })),
    [
      { body: passNote('Ana'), notice: { code: 'turn_passed', name: 'Ana' } },
      { body: noReplyNote('Ana'), notice: { code: 'turn_unanswered', name: 'Ana' } },
      { body: null, notice: undefined },
      { body: null, notice: undefined },
      { body: null, notice: undefined },
    ],
  );
});

async function setUpRepo(t: TestContext) {
  const started = await setUp(t);
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  mkdirSync(root);
  writeFileSync(join(root, 'a.ts'), 'a\n');
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args]);
  for (const setting of ['user.name=Persona', 'user.email=persona@example.com', 'commit.gpgsign=false', 'core.autocrlf=false']) {
    git('config', ...setting.split('='));
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'inicial');
  const ana = started.addAgent('Ana');
  started.moderator.setRepo(started.room.id, root);
  started.moderator.setEditor(started.room.id, ana);
  return started;
}

async function proposes(t: TestContext, language: InstallLanguage, opening: string): Promise<void> {
  t.after(() => setLanguage('es'));
  setLanguage(language);
  const { adapter, addAgent, say, events, ended } = await setUpRepo(t);
  addAgent('Beto');
  adapter.scripts.push(async (turn) => {
    const { revision } = await turn.call('repo_read', { path: 'a.ts' });
    await turn.call('repo_edit', { path: 'a.ts', revision, old_text: 'a', new_text: 'A', reason: 'prueba' });
    await turn.call('repo_commit', { message: 'feat: cambia a  \n\n\n\nCon detalle.  \n' });
    await turn.say('listo');
  });
  say('@Ana dale');
  await ended(1);
  const message = 'feat: cambia a\n\nCon detalle.';
  const [request] = events('commit_request');
  assert.deepEqual(request!.notice, { code: 'commit_requested', name: 'Ana', message });
  assert.equal(request!.body, `${opening}\n\n${message}`);

  let read: Record<string, any> = {};
  adapter.scripts.push(async (turn) => {
    read = await turn.call('read', { since: 0 });
    await turn.say('visto');
  });
  say('@Beto mirá');
  await ended(2);
  const forBeto: Record<string, unknown>[] = read.events;
  assert.ok(forBeto.some(({ body }) => body === `${opening}\n\n${message}`));
  assert.ok(forBeto.every((one) => !('notice' in one)));
  for (const text of [JSON.stringify(forBeto), adapter.turns[1]!.request.prompt]) assert.doesNotMatch(text, /commit_requested/);
  assert.ok(adapter.turns[1]!.request.prompt.includes(opening));
}

test('el pedido de commit guarda su mensaje ya limpio, su texto sale de ese dato y a los agentes no les llega', (t) =>
  proposes(t, 'es', 'Ana propuso commitear los cambios con este mensaje:'));

test('con la instalación en inglés, el pedido de commit queda escrito en inglés y así lo lee otro agente', (t) =>
  proposes(t, 'en', 'Ana proposed committing the changes with this message:'));

test('el dato de un aviso no cambia cuánto entra en lo que lee un agente', (t) => {
  const { db, agents, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const ana = agents.ensureManaged('Ana', 'claude-code', null);
  const message = 'x'.repeat(2000);
  const body = `Ana propuso commitear los cambios con este mensaje:\n\n${message}`;
  const insert = db.prepare(`INSERT INTO events (room_id, type, author, body, meta, created_at) VALUES (?, 'commit_request', ?, ?, ?, ?)`);
  const fillUntilFull = (meta: object): number => {
    const room = rooms.create(`Sala ${JSON.stringify(meta).length}`);
    rooms.join(room.id, ana);
    insert.run(room.id, ana, body, JSON.stringify(meta), new Date().toISOString());
    for (let sent = 1; ; sent++) {
      rooms.postMessage({ roomId: room.id, author: 'human', body: 'y'.repeat(500), clientId: crypto.randomUUID() });
      const page = rooms.pageSince(room.id, 0);
      assert.ok(page.events.every((one) => one.notice === undefined));
      if (page.hasMore) return sent;
    }
  };
  const withData = fillUntilFull({ turnId: 't1', notice: { code: 'commit_requested', name: 'Ana', message } });
  assert.equal(withData, fillUntilFull({ turnId: 't1' }));
  assert.ok(withData > 5);
  const shown = rooms.list().map(({ id }) => rooms.eventsSince(id, 0).find(({ type }) => type === 'commit_request')!.notice);
  assert.deepEqual(shown, [{ code: 'commit_requested', name: 'Ana', message }, undefined]);
});

test('un aviso guarda solo los valores de su código y el texto que sale de ellos, y uno que no corresponde al evento no se guarda', (t) => {
  const { db, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const room = rooms.create('Pruebas');
  const count = () => rooms.eventsSince(room.id, 0).length;
  const before = count();
  assert.throws(
    () => rooms.change(room.id, () => ({ type: 'commit_request', author: 'human', body: 'x', notice: { code: 'turn_passed', name: 'Ana' } })),
    /El aviso turn_passed no va en un evento commit_request/,
  );
  assert.equal(count(), before);

  const withMore = { code: 'turn_unanswered', name: 'Ana', later: 'un valor de más' } as const;
  rooms.change(room.id, () => ({ type: 'turn_end', author: 'system', body: 'otro texto', notice: withMore }));
  const { seq, body, notice } = rooms.eventsSince(room.id, 0).at(-1)!;
  assert.deepEqual({ body, notice }, { body: noReplyNote('Ana'), notice: { code: 'turn_unanswered', name: 'Ana' } });
  const { meta } = db.prepare('SELECT meta FROM events WHERE seq = ?').get(seq) as { meta: string };
  assert.deepEqual(JSON.parse(meta).notice, { code: 'turn_unanswered', name: 'Ana' });
});

test('un dato que esta versión no reconoce no se entrega, y el texto guardado queda', (t) => {
  const { db, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const room = rooms.create('Pruebas');
  const insert = db.prepare(`INSERT INTO events (room_id, type, author, body, meta, created_at) VALUES (?, 'turn_end', 'system', ?, ?, ?)`);
  const stored = [
    { code: 'turn_renamed', name: 'Ana' },
    { code: 'commit_requested', name: 'Ana', message: 'feat: a' },
    'turn_passed',
    { code: 'turn_passed', name: 'Ana', later: 'un valor que todavía no existe' },
  ];
  for (const notice of stored) insert.run(room.id, passNote('Ana'), JSON.stringify({ notice }), new Date().toISOString());
  const ends = rooms.eventsSince(room.id, 0).filter(({ type }) => type === 'turn_end');
  assert.deepEqual(ends.map(({ notice }) => notice), [undefined, undefined, undefined, { code: 'turn_passed', name: 'Ana' }]);
  assert.deepEqual(ends.map(({ body }) => body), stored.map(() => passNote('Ana')));
});
