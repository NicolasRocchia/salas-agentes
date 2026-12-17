import assert from 'node:assert/strict';
import { delimiter, isAbsolute } from 'node:path';
import { test } from 'node:test';
import { locate, programDirs } from '../src/server/adapters/find-program.ts';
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

test('busca en el PATH guardado solo si el programa no apareció antes', async (t) => {
  const dir = tempDir(t);
  const before = process.env.PATH;
  onEnd(t, () => (process.env.PATH = before));
  process.env.PATH = dir;
  const searched: string[][] = [];
  const find = (found: boolean) => (dirs: Iterable<string>) => (searched.push([...dirs]), found ? 'programa' : null);

  assert.equal(await locate(find(true)), 'programa');
  assert.equal(searched.length, 1);
  assert.equal(searched[0]![0], dir);

  assert.equal(await locate(find(false)), null);
  assert.equal(searched.length, 3);
  assert.equal(searched[1]![0], dir);
  assert.ok(!searched[2]!.includes(dir));
});
