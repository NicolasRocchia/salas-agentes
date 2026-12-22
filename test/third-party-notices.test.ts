import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { test } from 'node:test';
import manifest from '../package.json' with { type: 'json' };
import config from '../vite.config.ts';

test('el instalador lleva los avisos de licencia de las bibliotecas compiladas en la interfaz', () => {
  const { outDir = 'dist', license } = config.build ?? {};
  assert.ok(license, 'la compilación no genera el archivo de avisos');
  const path = posix.join(config.root ?? '', outDir, license === true ? '.vite/license.md' : license.fileName);
  const matches = (pattern: string) => posix.matchesGlob(path, pattern);
  const { files } = manifest.build;
  const packed = files.some((pattern) => !pattern.startsWith('!') && matches(pattern));
  const left = files.some((pattern) => pattern.startsWith('!') && matches(pattern.slice(1)));
  assert.ok(packed && !left, `${path} no entra en lo que se empaqueta`);
});
