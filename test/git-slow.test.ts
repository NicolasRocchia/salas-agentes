import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { promisify } from 'node:util';
import type { RequestError } from '../src/server/errors.ts';

// En su propio archivo, y sin importar nada que cargue git.ts antes: ese módulo toma execFile al cargarse.
test('si Git no termina a tiempo, asociar, leer y editar lo dicen, en lugar de culpar a la carpeta o a la ruta', async (t) => {
  const { execFile } = childProcess;
  t.after(() => {
    childProcess.execFile = execFile;
    syncBuiltinESMExports();
  });
  // Así informa Node un proceso que cortó porque se le terminó el plazo.
  const cut = () => Promise.reject(Object.assign(new Error('Command failed'), { code: null, killed: true, signal: 'SIGTERM' }));
  childProcess.execFile = Object.assign(() => {}, { [promisify.custom]: cut }) as unknown as typeof execFile;
  syncBuiltinESMExports();
  const { isIgnored, isLink, listFiles, requireGitFolder } = await import('../src/server/git.ts');

  const root = import.meta.dirname;
  for (const [name, attempt] of Object.entries({
    requireGitFolder: () => requireGitFolder(root),
    listFiles: () => listFiles(root),
    isLink: () => isLink(root, 'a.ts'),
    isIgnored: () => isIgnored(root, 'a.ts'),
  })) {
    await assert.rejects(attempt, (error: RequestError) => {
      assert.deepEqual([error.statusCode, error.problem], [409, { message: 'Git no terminó a tiempo. Probá de nuevo.', code: 'git_timed_out' }], name);
      return true;
    });
  }
});
