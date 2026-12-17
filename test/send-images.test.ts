import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { crc32 } from 'node:zlib';
import { MAX_UPLOAD_BYTES } from '../src/server/attachments.ts';
import { openHooks, openListed } from '../src/server/repo.ts';
import { tempDir } from './helpers.ts';
import { setUp as setUpRoom, type FakeTurn, type Json } from './moderator-setup.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

async function setUp(t: TestContext, files: Record<string, string | Uint8Array>) {
  const started = await setUpRoom(t);
  const { room, moderator, adapter, say, ended, events } = started;
  const base = realpathSync.native(tempDir(t));
  const root = join(base, 'repo');
  mkdirSync(root);
  execFileSync('git', ['init', '-q', root]);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  writeFileSync(join(base, 'fuera.png'), PNG);
  started.addAgent('Ana');
  moderator.setRepo(room.id, root);
  const inTurn = async (work: (turn: FakeTurn) => Promise<unknown>) => {
    let failure: unknown;
    adapter.scripts.push(async (turn) => {
      await work(turn).catch((error) => (failure = error));
    });
    const before = events('turn_end').length;
    say('@Ana mostrá');
    await ended(before + 1);
    if (failure) throw failure;
  };
  const stored = () => started.db.prepare('SELECT COUNT(*) AS total FROM attachments').get()!.total;
  return { ...started, inTurn, stored };
}

test('un agente de la app adjunta imágenes del repo, que se publican con su mensaje', async (t) => {
  const { rooms, room, events, inTurn, stored } = await setUp(t, {
    'capturas/inicio.png': PNG,
    'logo.gif': GIF,
    'nota.txt': 'hola',
    'grande.png': Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]),
    'ignorada.png': PNG,
    '.gitignore': 'ignorada.png\n',
  });
  const send = (turn: FakeTurn, paths: string[], body = 'mirá') =>
    turn.call('send', { body, attachments: paths.map((path) => ({ path })) });
  let first: Json = {};
  await inTurn(async (turn) => {
    assert.match((await send(turn, ['nota.txt'])).error, /nota\.txt: Solo se aceptan imágenes/);
    assert.match((await send(turn, ['grande.png'])).error, /pasa de 5 MB/);
    for (const path of ['ignorada.png', '../fuera.png', 'no-existe.png']) {
      assert.match((await send(turn, [path])).error, /no existe o no se puede leer/, path);
    }
    assert.match((await send(turn, ['logo.gif', 'LOGO.gif'])).error, /repetida/);
    const mixed = await turn.call('send', { body: 'x', attachments: [{ path: 'logo.gif', data: 'AAAA' }] }).then(
      (result) => result.error,
      () => 'rechazado',
    );
    assert.ok(mixed);
    assert.equal(stored(), 0);

    first = await send(turn, ['capturas/inicio.png', 'logo.gif']);
    assert.ok(first.seq);
    assert.equal((await send(turn, ['capturas/inicio.png', 'logo.gif'])).seq, first.seq);
    assert.match((await send(turn, ['logo.gif', 'capturas/inicio.png'])).error, /Ya respondiste/);
  });

  const message = events('message').find(({ seq }) => seq === first.seq)!;
  assert.deepEqual(message.attachments.map(({ mime, bytes }) => [mime, bytes]), [['image/png', PNG.length], ['image/gif', GIF.length]]);
  assert.deepEqual(rooms.attachments.read(room.id, message.attachments[0]!.id).data, new Uint8Array(PNG));
  assert.equal(stored(), 2);
  assert.deepEqual(events('turn_end').at(-1)!.repoFiles, ['capturas/inicio.png', 'logo.gif']);
});

test('si las imágenes no entran, no se publica el mensaje ni quedan guardadas', async (t) => {
  const { db, rooms, room, events, inTurn, stored } = await setUp(t, { 'a.png': PNG });
  const filler = rooms.attachments.store(room.id, 'human', GIF);
  db.prepare('UPDATE attachments SET bytes = ? WHERE id = ?').run(1024 ** 3, filler.id);
  await inTurn(async (turn) => {
    assert.match((await turn.call('send', { body: 'mirá', attachments: [{ path: 'a.png' }] })).error, /Se llenó el espacio/);
  });
  assert.equal(stored(), 1);
  assert.equal(events('message').filter(({ author }) => author !== 'human').length, 0);
});

test('si el archivo cambia entre que se abre y se vuelve a mirar su ruta, no se entrega', async (t) => {
  const root = realpathSync.native(tempDir(t));
  writeFileSync(join(root, 'a.png'), PNG);
  t.after(() => {
    openHooks.afterOpen = () => {};
  });
  openHooks.afterOpen = () => {
    renameSync(join(root, 'a.png'), join(root, 'viejo.png'));
    writeFileSync(join(root, 'a.png'), GIF);
  };
  assert.equal(await openListed(root, 'a.png'), null);
  openHooks.afterOpen = () => {};
  const opened = await openListed(root, 'a.png');
  assert.equal(opened?.size, GIF.length);
  await opened!.file.close();
});

// Un PNG válido del tamaño pedido: un bloque de texto de relleno antes del final.
const pngOf = (bytes: number) => {
  const body = Buffer.concat([Buffer.from('tEXt', 'latin1'), Buffer.alloc(bytes, 0x61)]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(bytes);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([PNG.subarray(0, PNG.length - 12), head, body, crc, PNG.subarray(PNG.length - 12)]);
};

test('el cupo de subidas se mira antes de leer, se cobra solo lo publicado y los pendientes vencidos no traban', async (t) => {
  const big = pngOf(4.5 * 1024 * 1024);
  const { db, rooms, room, events, inTurn, stored } = await setUp(t, { 'a.png': big, 'b.png': big, 'c.png': big, 'd.png': big });
  const all = ['a.png', 'b.png', 'c.png', 'd.png'].map((path) => ({ path }));
  const send = (turn: FakeTurn) => turn.call('send', { body: 'mirá', attachments: all });
  const filler = rooms.attachments.store(room.id, 'human', GIF);
  db.prepare('UPDATE attachments SET bytes = ? WHERE id = ?').run(1024 ** 3, filler.id);

  await inTurn(async (turn) => assert.match((await send(turn)).error, /Se llenó el espacio/));
  db.prepare(`UPDATE attachments SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?`).run(filler.id);
  await inTurn(async (turn) => assert.ok((await send(turn)).seq));
  await inTurn(async (turn) => assert.ok((await send(turn)).seq));
  assert.ok(3 * all.length * big.length > MAX_UPLOAD_BYTES);
  await inTurn(async (turn) => assert.match((await send(turn)).error, /Mandaste demasiadas imágenes seguidas/));

  assert.equal(stored(), 2 * all.length);
  assert.equal(events('message').filter(({ author }) => author !== 'human').length, 2);
});
