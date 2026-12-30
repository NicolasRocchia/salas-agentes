import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, linkSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { crc32 } from 'node:zlib';
import { MAX_UPLOAD_BYTES } from '../src/server/attachments.ts';
import { openHooks, openListed, Repos } from '../src/server/repo.ts';
import { texts } from '../src/shared/texts/index.ts';
import { refusalOf, tempDir } from './helpers.ts';
import { setUp as setUpRoom, type FakeTurn, type Json } from './moderator-setup.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

const withSize = (png: Buffer, width: number, height: number) => {
  const copy = Buffer.from(png);
  copy.writeUInt32BE(width, 16);
  copy.writeUInt32BE(height, 20);
  copy.writeUInt32BE(crc32(copy.subarray(12, 29)), 29);
  return copy;
};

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
  return { ...started, base, root, inTurn, stored };
}

test('un agente de la app adjunta imágenes del repo, que se publican con su mensaje', async (t) => {
  const { base, root, db, rooms, changes, moderator, room, events, inTurn, stored } = await setUp(t, {
    'capturas/inicio.png': PNG,
    'Rotas/Crece.png': PNG,
    'Rotas/Vacia.png': '',
    'Rotas/Ancha.png': withSize(PNG, 8001, 2),
    'Rotas/Nota.txt': 'hola',
    'Rotas/Grande.png': Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]),
    'logo.gif': GIF,
    'ignorada.png': PNG,
    '.gitignore': 'ignorada.png\n',
  });
  const send = (turn: FakeTurn, paths: string[], body = 'mirá') =>
    turn.call('send', { body, attachments: paths.map((path) => ({ path })) });
  linkSync(join(base, 'fuera.png'), join(root, 'dura.png'));
  const repos = new Repos(rooms, changes);
  // Desde la pantalla, cambiar el repo o quitar al agente corta antes el turno: acá se cambian por debajo para llegar a esas defensas.
  const setRepo = (path: string | null) => void db.prepare('UPDATE rooms SET repo = ? WHERE id = ?').run(path, room.id);
  const setPresent = (agentId: string, present: 0 | 1) =>
    void db.prepare('UPDATE room_agents SET present = ? WHERE room_id = ? AND agent_id = ?').run(present, room.id, agentId);
  t.after(() => {
    openHooks.afterOpen = () => {};
  });
  let first: Json = {};
  await inTurn(async (turn) => {
    const real = moderator.turnByToken(turn.request.token)!;
    const refuses = (paths: string[], statusCode: number, code: string, values?: object) =>
      assert.rejects(repos.images(real, paths, () => {}), { statusCode, code, ...(values && { values }) }, code);
    const format = { message: 'Solo se aceptan imágenes PNG, JPEG, WEBP o GIF.', code: 'image_format' };
    const empty = { message: 'La imagen está vacía.', code: 'image_empty' };
    const wide = { message: 'La imagen mide 8001×2: el máximo es 8000 píxeles por lado.', code: 'image_side_too_long', values: { width: 8001, height: 2, count: 8000 } };
    for (const [asked, listed, statusCode, problem] of [
      ['./ROTAS\\NOTA.TXT', 'Rotas/Nota.txt', 415, format],
      ['rotas/vacia.png', 'Rotas/Vacia.png', 400, empty],
      ['rotas/ancha.png', 'Rotas/Ancha.png', 413, wide],
    ] as const) {
      assert.equal((await send(turn, [asked])).error, `${listed}: ${problem.message}`);
      await refuses([asked], statusCode, 'repo_image_problem', { path: listed, problem });
    }
    assert.equal((await send(turn, ['ROTAS/grande.PNG'])).error, 'Rotas/Grande.png pasa de 5 MB.');
    await refuses(['ROTAS/grande.PNG'], 413, 'repo_image_too_large', { path: 'Rotas/Grande.png' });
    openHooks.afterOpen = () => appendFileSync(join(root, 'Rotas/Crece.png'), Buffer.alloc(5 * 1024 * 1024));
    await refuses(['rotas/crece.png'], 413, 'repo_image_too_large', { path: 'Rotas/Crece.png' });
    openHooks.afterOpen = () => {};
    for (const path of ['ignorada.png', '../fuera.png', 'no-existe.png', 'dura.png']) {
      assert.equal((await send(turn, [path])).error, texts().errors.repo_file_missing, path);
      await refuses([path], 404, 'repo_file_missing');
    }
    assert.equal((await send(turn, ['logo.gif', 'LOGO.gif'])).error, texts().errors.image_repeated);
    await refuses(['logo.gif', 'LOGO.gif'], 400, 'image_repeated');
    setRepo(null);
    assert.equal((await send(turn, ['logo.gif'])).error, texts().errors.room_without_repo_images);
    await refuses(['logo.gif'], 409, 'room_without_repo_images');
    setRepo(root);
    const other = join(base, 'otro');
    openHooks.afterOpen = () => setRepo(other);
    assert.equal((await send(turn, ['capturas/inicio.png'])).error, texts().errors.post_repo_changed);
    openHooks.afterOpen = () => {};
    assert.deepEqual(refusalOf(() => rooms.answerTurn(real, { body: 'x', images: { repo: root, images: [] } })), [409, 'post_repo_changed']);
    setRepo(root);
    openHooks.afterOpen = () => setPresent(real.agentId, 0);
    assert.equal((await send(turn, ['capturas/inicio.png'])).error, texts().errors.post_left_room);
    openHooks.afterOpen = () => {};
    assert.deepEqual(refusalOf(() => rooms.answerTurn(real, { body: 'x', images: { repo: root, images: [] } })), [409, 'post_left_room']);
    setPresent(real.agentId, 1);
    const mixed = await turn.call('send', { body: 'x', attachments: [{ path: 'logo.gif', data: 'AAAA' }] }).then(
      (result) => result.error,
      () => 'rechazado',
    );
    assert.ok(mixed);
    assert.equal(stored(), 0);

    first = await send(turn, ['capturas/inicio.png', 'logo.gif']);
    assert.ok(first.seq);
    assert.equal((await send(turn, ['capturas/inicio.png', 'logo.gif'])).seq, first.seq);
    assert.equal((await send(turn, ['logo.gif', 'capturas/inicio.png'])).error, texts().errors.turn_answered);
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
