import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUpdateCheck, isNewer, parseVersion } from '../src/server/update.ts';
import { startServer } from '../src/server/server.ts';
import { freePort, onEnd, tempDir } from './helpers.ts';

type Reply = () => Response | Promise<Response>;

function fetcherOf(reply: Reply) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return reply();
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

const release = (tag: unknown, extra: object = {}) => () =>
  Response.json({ tag_name: tag, draft: false, prerelease: false, ...extra });

const latestFor = (current: string, reply: Reply) => createUpdateCheck(current, fetcherOf(reply).fetcher)();

test('avisa solo si la versión publicada es mayor', async () => {
  assert.equal(await latestFor('0.1.0', release('v0.2.0')), '0.2.0');
  assert.equal(await latestFor('0.9.0', release('0.10.0')), '0.10.0');
  assert.equal(await latestFor('0.2.0', release('v0.2.0')), null);
  assert.equal(await latestFor('1.0.0', release('v0.9.9')), null);
});

test('no avisa de borradores, versiones previas ni etiquetas que no son una versión', async () => {
  assert.equal(await latestFor('0.1.0', release('v0.2.0', { draft: true })), null);
  assert.equal(await latestFor('0.1.0', release('v0.2.0', { prerelease: true })), null);
  assert.equal(await latestFor('0.1.0', () => Response.json({ tag_name: 'v0.2.0' })), null);
  for (const tag of ['v0.2.0-rc.1', '0.2', 'v00.2.0', '0.2.0+build', '1.2.3.4', `1.2.${'9'.repeat(30)}`, 'vv1.2.3', '<b>9.9.9</b>', 7, null]) {
    assert.equal(await latestFor('0.1.0', release(tag)), null, String(tag));
  }
  assert.equal(await latestFor('no-es-version', release('v9.9.9')), null);
});

test('cualquier fallo de la consulta queda en silencio', async () => {
  assert.equal(await latestFor('0.1.0', () => { throw new TypeError('sin red'); }), null);
  assert.equal(await latestFor('0.1.0', () => new Response('{}', { status: 404 })), null);
  assert.equal(await latestFor('0.1.0', () => new Response('límite', { status: 403 })), null);
  assert.equal(await latestFor('0.1.0', () => new Response('<html>')), null);
  assert.equal(await latestFor('0.1.0', () => new Response('null')), null);
  assert.equal(await latestFor('0.1.0', () => new Response(null)), null);
});

test('corta una respuesta demasiado grande sin leerla entera', async () => {
  let sent = 0;
  let cancelled = false;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent++;
      controller.enqueue(new Uint8Array(65_536).fill(32));
    },
    cancel() {
      cancelled = true;
    },
  });
  assert.equal(await latestFor('0.1.0', () => new Response(endless)), null);
  assert.ok(cancelled);
  assert.ok(sent < 40, `leyó ${sent} bloques`);
});

test('consulta una sola vez por apertura, también si falla o si llegan pedidos a la vez', async () => {
  const good = fetcherOf(release('v0.2.0'));
  const check = createUpdateCheck('0.1.0', good.fetcher);
  assert.deepEqual(await Promise.all([check(), check()]), ['0.2.0', '0.2.0']);
  await check();
  assert.equal(good.calls.length, 1);

  const bad = fetcherOf(() => { throw new TypeError('sin red'); });
  const failing = createUpdateCheck('0.1.0', bad.fetcher);
  await failing();
  await failing();
  assert.equal(bad.calls.length, 1);
});

test('el pedido va a una dirección fija, sin seguir redirecciones ni mandar nada propio', async () => {
  const { fetcher, calls } = fetcherOf(release('v0.2.0'));
  await createUpdateCheck('0.1.0', fetcher)();
  const [{ url, init }] = calls as [{ url: string; init: RequestInit }];
  assert.equal(url, 'https://api.github.com/repos/NicolasRocchia/salas-agentes/releases/latest');
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal instanceof AbortSignal);
  assert.deepEqual(init.headers, { Accept: 'application/vnd.github+json', 'User-Agent': 'salas-agentes' });
  assert.equal(init.body, undefined);
});

test('compara las versiones por número, no por texto', () => {
  const v = (text: string) => parseVersion(text)!;
  assert.ok(isNewer(v('0.10.0'), v('0.9.0')));
  assert.ok(isNewer(v('1.0.0'), v('0.99.99')));
  assert.ok(isNewer(v('0.1.1'), v('0.1.0')));
  assert.ok(!isNewer(v('0.1.0'), v('0.1.0')));
  assert.ok(!isNewer(v('0.1.9'), v('0.2.0')));
});

test('la app solo consulta si está instalada y no se apagó el aviso', async (t) => {
  const real = globalThis.fetch;
  const before = process.env.SALAS_SIN_ACTUALIZACIONES;
  const outside: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).startsWith('http://127.0.0.1:')) return real(url, init);
    outside.push(String(url));
    return Response.json({ tag_name: 'v9.0.0', draft: false, prerelease: false });
  }) as typeof fetch;
  onEnd(t, () => {
    globalThis.fetch = real;
    if (before === undefined) delete process.env.SALAS_SIN_ACTUALIZACIONES;
    else process.env.SALAS_SIN_ACTUALIZACIONES = before;
  });

  const latest = async (appVersion?: string) => {
    const port = await freePort();
    const server = await startServer({ dataDir: tempDir(t), port, offeredLanguages: ['es'], ...(appVersion && { appVersion }) });
    try {
      return ((await (await real(`http://127.0.0.1:${port}/api/update`)).json()) as { latest: string | null }).latest;
    } finally {
      await server.close();
    }
  };

  delete process.env.SALAS_SIN_ACTUALIZACIONES;
  assert.equal(await latest(), null);
  assert.deepEqual(outside, []);

  process.env.SALAS_SIN_ACTUALIZACIONES = '1';
  assert.equal(await latest('0.1.0'), null);
  assert.deepEqual(outside, []);

  delete process.env.SALAS_SIN_ACTUALIZACIONES;
  assert.equal(await latest('0.1.0'), '9.0.0');
  assert.equal(outside.length, 1);
});

test('la entrada para agentes de otra PC no ofrece la consulta', async (t) => {
  const port = await freePort();
  const remotePort = await freePort();
  const server = await startServer({ dataDir: tempDir(t), port, remotePort, offeredLanguages: ['es'] });
  onEnd(t, () => server.close());
  assert.equal((await fetch(`http://127.0.0.1:${remotePort}/api/update`)).status, 404);
});
