import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.ts';
import { setUp } from './moderator-setup.ts';

test('la sala dice cuál fue el último paso del agente en su turno, y lo olvida al terminar', async (t) => {
  const { rooms, room, moderator, adapter, addAgent, say, ended } = await setUp(t);
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  mkdirSync(join(root, 'src'), { recursive: true });
  execFileSync('git', ['init', '-q', root]);
  writeFileSync(join(root, 'src', 'cache.ts'), 'export const ttl = 60;\n');
  mkdirSync(dirname(join(root, 'docs', 'notas.md')), { recursive: true });
  writeFileSync(join(root, 'docs', 'notas.md'), 'nada');
  addAgent('Ana');
  moderator.setRepo(room.id, root);

  const step = () => rooms.find(room.id).turn?.step;
  const published: unknown[] = [];
  const stop = rooms.subscribe((notice) => {
    if (notice.type === 'room' && notice.room.turn?.step) published.push(notice.room.turn.step);
  });
  t.after(stop);

  let failure: unknown;
  adapter.scripts.push(async (turn) => {
    try {
      assert.equal(step(), undefined);
      await turn.call('read', { since: 0 });
      assert.deepEqual(step(), { tool: 'read', target: null });
      await turn.call('repo_list', {});
      assert.deepEqual(step(), { tool: 'repo_list', target: null });
      await turn.call('repo_list', { path: 'SRC\\' });
      assert.deepEqual(step(), { tool: 'repo_list', target: 'SRC' });
      await turn.call('repo_search', { query: 'ttl' });
      assert.deepEqual(step(), { tool: 'repo_search', target: 'ttl' });
      await turn.call('repo_read', { path: './src/cache.ts' });
      assert.deepEqual(step(), { tool: 'repo_read', target: 'src/cache.ts' });
      // Lo que se rechaza no es un paso: queda el último que salió bien.
      assert.match((await turn.call('repo_read', { path: 'src/no-existe.ts' })).error, /no existe/);
      assert.deepEqual(step(), { tool: 'repo_read', target: 'src/cache.ts' });
      await turn.call('doc_patch', { section: 'Plan', content: 'uno', reason: 'empezar' });
      assert.deepEqual(step(), { tool: 'doc_patch', target: 'Plan' });
      await turn.call('doc_read', {});
      assert.deepEqual(step(), { tool: 'doc_read', target: null });
      assert.equal((await turn.call('doc_patch', { section: 'Plan', content: 'uno', reason: 'repetir' })).saved, false, 'guardar lo mismo no es una edición');
      assert.deepEqual(step(), { tool: 'doc_read', target: null });
      await turn.say('listo');
      assert.deepEqual(step(), { tool: 'send', target: null });
    } catch (error) {
      failure = error;
    }
  });
  say('@Ana mirá el caché');
  await ended(1);
  if (failure) throw failure;
  assert.equal(rooms.find(room.id).turn, null);
  assert.deepEqual(published.at(-1), { tool: 'send', target: null });
  assert.ok(published.some((each) => JSON.stringify(each) === JSON.stringify({ tool: 'repo_read', target: 'src/cache.ts' })));
});
