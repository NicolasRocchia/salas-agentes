import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { Moderator } from '../src/server/moderator.ts';
import { onEnd, openRooms, tempDir } from './helpers.ts';

test('la interfaz servida por Salas y sus errores impiden ser enmarcados', async (t) => {
  const dir = tempDir(t);
  const webDir = join(dir, 'web');
  mkdirSync(webDir);
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>Salas</title>');
  const resources = openRooms(dir);
  const host = '127.0.0.1:4310';
  const moderator = new Moderator({ ...resources, adapters: [], mcpUrl: `http://${host}/mcp` });
  const app = await createApp({ ...resources, moderator, allowedHosts: [host], webDir });
  onEnd(t, async () => {
    await app.close();
    resources.db.close();
  });

  for (const method of ['GET', 'HEAD'] as const) {
    const page = await app.inject({ method, url: '/', headers: { host } });
    assert.equal(page.statusCode, 200);
    assert.match(String(page.headers['content-type']), /^text\/html/);
    assert.equal(page.headers['content-security-policy'], "frame-ancestors 'none'");
    assert.equal(page.headers['x-frame-options'], 'DENY');
    if (method === 'GET') assert.match(page.body, /<title>Salas<\/title>/);
  }

  for (const [url, requestHost, expected] of [
    ['/no-existe', host, 404],
    ['/', 'otra-web.example', 403],
  ] as const) {
    const response = await app.inject({ url, headers: { host: requestHost } });
    assert.equal(response.statusCode, expected);
    assert.equal(response.headers['content-security-policy'], "frame-ancestors 'none'");
    assert.equal(response.headers['x-frame-options'], 'DENY');
  }
});
