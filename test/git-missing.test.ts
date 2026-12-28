import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { RequestError } from '../src/server/errors.ts';
import { requireCommittable, requireGitFolder } from '../src/server/git.ts';
import { tempDir } from './helpers.ts';

// En su propio archivo: Git se busca una vez por proceso, y acá nada lo tiene que haber encontrado antes.
test('sin Git en esta PC, lo que lo necesita rechaza con su código, y la ruta y la carpeta se miran antes de buscarlo', async (t) => {
  const path = process.env.PATH;
  t.after(() => void (process.env.PATH = path));
  process.env.PATH = tempDir(t);
  const told = (status: number, problem: object) => (error: RequestError) => {
    assert.deepEqual([error.statusCode, error.problem], [status, problem]);
    return true;
  };
  const missing = told(409, { message: 'No encontré Git. Instalalo y volvé a abrir la app.', code: 'git_missing' });
  assert.throws(() => requireCommittable(tempDir(t), ['a.ts']), missing);
  await assert.rejects(requireGitFolder(tempDir(t)), missing);
  await assert.rejects(requireGitFolder('repo'), told(400, { message: 'Escribí la ruta completa de la carpeta.', code: 'repo_path_not_absolute' }));
  await assert.rejects(requireGitFolder(join(tempDir(t), 'no-existe')), told(400, { message: 'No encontré esa carpeta.', code: 'repo_folder_not_found' }));
});
