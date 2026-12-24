import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { findCodex } from '../src/server/adapters/codex.ts';
import { locate, macAppDirs, programDirs } from '../src/server/adapters/find-program.ts';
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

test('en Mac encuentra el Claude Code que trae la app, primero el más nuevo', { skip: process.platform === 'win32' }, (t) => {
  const home = tempDir(t);
  const place = (version: string) =>
    join(home, 'Library/Application Support/Claude/claude-code', version, 'abc/claude.app/Contents/MacOS');
  for (const version of ['2.1.99', '2.1.355', '2.1.100']) mkdirSync(place(version), { recursive: true });
  assert.deepEqual(macAppDirs(home).filter((dir) => dir.startsWith(home)), ['2.1.355', '2.1.100', '2.1.99'].map(place));
  assert.ok(!macAppDirs(join(home, 'vacía')).some((dir) => dir.startsWith(home)));
});

test('fuera de Windows encuentra Codex sin extensión', { skip: process.platform === 'win32' }, (t) => {
  const dir = tempDir(t);
  assert.equal(findCodex([dir]), null);
  writeFileSync(join(dir, 'codex'), '#!/bin/sh\n');
  chmodSync(join(dir, 'codex'), 0o755);
  assert.deepEqual(findCodex([dir]), { command: join(dir, 'codex'), prefix: [] });
});
