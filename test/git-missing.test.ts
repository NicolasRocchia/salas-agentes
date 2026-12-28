import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RequestError } from '../src/server/errors.ts';
import { requireCommittable, requireGitFolder } from '../src/server/git.ts';
import { tempDir } from './helpers.ts';

// En su propio archivo: Git se busca una vez por proceso, y acá nada lo tiene que haber encontrado antes.
test('sin Git en esta PC, lo que lo necesita rechaza con su código', async (t) => {
  const path = process.env.PATH;
  t.after(() => void (process.env.PATH = path));
  process.env.PATH = tempDir(t);
  const missing = (error: RequestError) => {
    assert.deepEqual([error.statusCode, error.problem], [409, { message: 'No encontré Git. Instalalo y volvé a abrir la app.', code: 'git_missing' }]);
    return true;
  };
  assert.throws(() => requireCommittable(tempDir(t), ['a.ts']), missing);
  await assert.rejects(requireGitFolder(tempDir(t)), missing);
});
