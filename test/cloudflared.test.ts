import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ensureCloudflared, sha256Of } from '../instalador/cloudflared.ts';
import { tempDir } from './helpers.ts';

test('al instalador solo entra el cloudflared cuya suma coincide con la fijada', async (t) => {
  const path = join(tempDir(t), 'bin', 'cloudflared.exe');
  const good = new TextEncoder().encode('el binario esperado');
  const pinned = { path, sha256: sha256Of(good), version: 'prueba' };
  let downloads = 0;
  const serving = (bytes: Uint8Array) => async () => {
    downloads++;
    return bytes;
  };

  await assert.rejects(ensureCloudflared(pinned, serving(new TextEncoder().encode('otro binario'))), /no coincide con la suma fijada/);
  assert.equal(existsSync(path), false);

  assert.equal(await ensureCloudflared(pinned, serving(good)), 'descargado');
  assert.deepEqual(readFileSync(path), Buffer.from(good));
  assert.equal(await ensureCloudflared(pinned, serving(good)), 'ya estaba');
  assert.equal(downloads, 2);

  writeFileSync(path, 'alguien lo cambió');
  assert.equal(await ensureCloudflared(pinned, serving(good)), 'descargado');
  assert.deepEqual(readFileSync(path), Buffer.from(good));
});
