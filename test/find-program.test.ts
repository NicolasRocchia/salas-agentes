import assert from 'node:assert/strict';
import { delimiter, isAbsolute } from 'node:path';
import { test } from 'node:test';
import { programDirs } from '../src/server/adapters/find-program.ts';
import { onEnd, tempDir } from './helpers.ts';

test('busca en el PATH y descarta las carpetas relativas', (t) => {
  const dir = tempDir(t);
  const before = process.env.PATH;
  onEnd(t, () => (process.env.PATH = before));
  process.env.PATH = ['.', `"${dir}"`].join(delimiter);
  const dirs = [...programDirs()];
  assert.equal(dirs[0], dir);
  assert.ok(dirs.every(isAbsolute));
});
