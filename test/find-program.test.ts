import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { findCodex } from '../src/server/adapters/codex.ts';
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

test('en Mac busca el Claude Code que trae la app, primero el más nuevo', { skip: process.platform !== 'darwin' }, (t) => {
  const home = tempDir(t);
  const before = process.env.HOME;
  onEnd(t, () => (process.env.HOME = before));
  process.env.HOME = home;
  const own = () => [...programDirs()].filter((dir) => dir.startsWith(home));
  const place = (version: string) =>
    join(home, 'Library/Application Support/Claude/claude-code', version, 'abc/claude.app/Contents/MacOS');
  assert.deepEqual(own(), [join(home, '.local/bin')]);
  for (const version of ['2.1.99', '2.1.355', '2.1.100']) mkdirSync(place(version), { recursive: true });
  assert.deepEqual(own(), [join(home, '.local/bin'), ...['2.1.355', '2.1.100', '2.1.99'].map(place)]);
});

test('fuera de Windows encuentra Codex sin extensión', { skip: process.platform === 'win32' }, (t) => {
  const dir = tempDir(t);
  assert.equal(findCodex([dir]), null);
  writeFileSync(join(dir, 'codex'), '#!/bin/sh\n');
  chmodSync(join(dir, 'codex'), 0o755);
  assert.deepEqual(findCodex([dir]), { command: join(dir, 'codex'), prefix: [] });
});
