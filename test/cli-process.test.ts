import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TurnRequest } from '../src/server/adapters/adapter.ts';
import { cleanResult, CliProcess } from '../src/server/adapters/cli-process.ts';
import { tempDir } from './helpers.ts';

test('lo que explica un adaptador se recorta a 500 posiciones sin partir un carácter visible, con el token ya oculto', () => {
  const told = (error: string) => cleanResult({ ok: false, error, exitCode: 1 }, 'secreto').error;
  assert.equal(told('a'.repeat(500)), 'a'.repeat(500));
  assert.equal(told(`${'a'.repeat(499)}🐝b`), 'a'.repeat(499));
  assert.equal(told(`${'a'.repeat(499)}e\u0301b`), 'a'.repeat(499));
  assert.equal(told(`secreto ${'a'.repeat(495)}🐝`), `••• ${'a'.repeat(495)}`);
});

test('de lo que un programa imprime al fallar quedan las últimas 500 posiciones, sin partir un carácter aunque llegue en trozos', async (t) => {
  const dir = tempDir(t);
  writeFileSync(
    join(dir, 'falla.mjs'),
    `const bee = Buffer.from('🐝');
process.stderr.write(Buffer.concat([Buffer.from('x'), ...Array(300).fill(bee), bee.subarray(0, 2)]));
setTimeout(() => process.stderr.write(Buffer.concat([bee.subarray(2), Buffer.from('y')])), 300);
`,
  );
  const request = { workdir: dir, token: 'secreto' } as TurnRequest;
  const child = new CliProcess({ command: process.execPath, prefix: [join(dir, 'falla.mjs')] }, [], request, new AbortController().signal);
  t.after(() => child.dispose());
  for await (const message of child.messages()) assert.fail(`no esperaba ${JSON.stringify(message)}`);
  assert.deepEqual(await child.exit(), { exitCode: 0, stderr: `${'🐝'.repeat(249)}y`, startProblem: null });
});
