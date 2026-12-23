import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { detectImage, DOWNLOAD_WINDOW_MS, MAX_DOWNLOAD_BYTES, requireImage } from '../src/server/attachments.ts';
import { onEnd, openRooms, tempDir, until } from './helpers.ts';
import { setUp, type Json } from './moderator-setup.ts';

// Imágenes reales de 1×1. El JPEG es gris, con tablas de Huffman de un solo símbolo: DC 0 y fin de bloque.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const WEBP = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
const huffman = (tableClass: string) => `ffc40014${tableClass}01${'00'.repeat(15)}00`;
const JPEG = Buffer.from(
  [
    'ffd8',
    `ffdb004300${'01'.repeat(64)}`,
    'ffc0000b080001000101011100',
    huffman('00'),
    huffman('10'),
    'ffda0008010100003f00',
    '3f',
    'ffd9',
  ].join(''),
  'hex',
);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

const withSize = (png: Buffer, width: number) => {
  const copy = Buffer.from(png);
  copy.writeUInt32BE(width, 16);
  copy.writeUInt32BE(crc32(copy.subarray(12, 29)), 29);
  return copy;
};

const pngChunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, body, crc]);
};

// Antes del final: un bloque de texto de relleno, válido, para llegar al tamaño pedido.
const pngOf = (bytes: number) =>
  Buffer.concat([PNG.subarray(0, PNG.length - 12), pngChunk('tEXt', Buffer.alloc(bytes, 0x61)), PNG.subarray(PNG.length - 12)]);

// El GIF de 1×1: encabezado con paleta (19 bytes), extensión (8), cuadro (14) y cierre.
const GIF_FRAME = GIF.subarray(27, 41);
const gifWith = (frames: Buffer[]) => Buffer.concat([GIF.subarray(0, 19), ...frames, Buffer.from([0x3b])]);
const movedFrame = (left: number) => {
  const frame = Buffer.from(GIF_FRAME);
  frame.writeUInt16LE(left, 1);
  return frame;
};

async function setUpImages(t: Parameters<typeof setUp>[0]) {
  const started = await setUp(t);
  const { app, host, origin, room } = started;
  const upload = async (data: Buffer, type = 'image/png', roomId = room.id) => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/rooms/${roomId}/attachments`,
      headers: { host, origin, 'content-type': type },
      payload: data,
    });
    return { status: response.statusCode, body: response.json() as Json };
  };
  const post = async (body: string, attachments?: string[], clientId: string = crypto.randomUUID()) => {
    const payload = { body, clientId, ...(attachments && { attachments }) };
    const response = await app.inject({ method: 'POST', url: `/api/rooms/${room.id}/messages`, headers: { host, origin }, payload });
    return { status: response.statusCode, body: response.json() as Json };
  };
  const fetchImage = (id: string) =>
    app.inject({ method: 'GET', url: `/api/rooms/${room.id}/attachments/${id}`, headers: { host } });
  return { ...started, upload, post, fetchImage };
}

test('reconoce las imágenes por su contenido y rechaza las cortadas o enormes', () => {
  assert.deepEqual([PNG, JPEG, GIF, WEBP].map((image) => requireImage(image)), ['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
  assert.equal(detectImage(SVG), null);
  assert.equal(detectImage(Buffer.from('RIFF\0\0\0\0WAVE')), null);
  for (const image of [PNG, JPEG, GIF, WEBP]) {
    assert.throws(() => requireImage(image.subarray(0, image.length - 1)), /dañada o incompleta/);
  }
  assert.throws(() => requireImage(PNG.subarray(0, 12)), /dañada o incompleta/);
  assert.throws(() => requireImage(withSize(PNG, 0)), /dañada o incompleta/);
  assert.throws(() => requireImage(withSize(PNG, 9000)), /9000×1/);
  assert.throws(() => requireImage(PNG, 'image/gif'), /no image\/gif/);
  assert.throws(() => requireImage(Buffer.alloc(5 * 1024 * 1024 + 1)), { statusCode: 413, code: 'image_too_large', message: 'La imagen pasa de 5 MB.' });
});

test('se revisan los bloques y los cuadros, no solo el principio y el final', () => {
  const halved = Buffer.concat([PNG.subarray(0, 40), PNG.subarray(PNG.length - 12)]);
  assert.throws(() => requireImage(halved), /dañada o incompleta/);
  const flipped = Buffer.from(PNG);
  flipped.writeUInt8(flipped.readUInt8(45) ^ 0xff, 45);
  assert.throws(() => requireImage(flipped), /dañada o incompleta/);
  assert.equal(requireImage(pngOf(1000)), 'image/png');
  const withoutData = Buffer.concat([PNG.subarray(0, 33), PNG.subarray(PNG.length - 12)]);
  assert.throws(() => requireImage(withoutData), /dañada o incompleta/);
  const emptyWebp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([22, 0, 0, 0]), Buffer.from('WEBPVP8X'), Buffer.from([10, 0, 0, 0]), Buffer.alloc(10)]);
  assert.throws(() => requireImage(emptyWebp), /dañada o incompleta/);

  assert.equal(requireImage(gifWith([GIF_FRAME, GIF_FRAME])), 'image/gif');
  assert.throws(() => requireImage(gifWith([])), /dañada o incompleta/);
  assert.throws(() => requireImage(gifWith([movedFrame(9000)])), /9001×1/);
  assert.throws(() => requireImage(gifWith(Array(1001).fill(GIF_FRAME))), /más de 1000 cuadros/);
  const halvedGif = Buffer.concat([GIF.subarray(0, 30), GIF.subarray(GIF.length - 3)]);
  assert.throws(() => requireImage(halvedGif), /dañada o incompleta/);
});

test('la persona sube una imagen válida y se rechazan las demás', async (t) => {
  const { app, host, origin, db, upload } = await setUpImages(t);
  const sent = await upload(PNG, 'image/jpeg');
  assert.equal(sent.status, 201);
  assert.deepEqual({ mime: sent.body.mime, bytes: sent.body.bytes }, { mime: 'image/png', bytes: PNG.length });
  assert.equal((await upload(SVG, 'application/octet-stream')).status, 415);
  assert.equal((await upload(PNG.subarray(0, PNG.length - 4))).status, 415);
  const huge = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
  const tooBig = await upload(huge);
  assert.deepEqual([tooBig.status, tooBig.body], [413, { message: 'La imagen pasa de 5 MB.', code: 'image_too_large' }]);
  assert.equal((await upload(PNG, 'image/png', 'otra')).status, 404);
  const large = pngOf(2 * 1024 * 1024);
  assert.deepEqual([(await upload(large)).status, (await upload(large)).body.bytes], [201, large.length]);

  const elsewhere = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    headers: { host, origin, 'content-type': 'image/png' },
    payload: PNG,
  });
  assert.equal(elsewhere.statusCode, 415);

  db.prepare('UPDATE attachments SET bytes = ? WHERE id = ?').run(1024 ** 3, sent.body.id);
  const full = await upload(GIF);
  assert.equal(full.status, 409);
  assert.match(full.body.message, /Se llenó el espacio/);
  db.prepare(`UPDATE attachments SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?`).run(sent.body.id);
  assert.equal((await upload(GIF)).status, 201);
});

test('reintentar un envío con el mismo client_id exige las mismas imágenes', async (t) => {
  const { upload, post, events } = await setUpImages(t);
  const [first, second] = [(await upload(PNG)).body.id, (await upload(GIF)).body.id];
  const clientId = crypto.randomUUID();
  const sent = await post('mirá', [first], clientId);
  assert.equal(sent.status, 201);
  const repeated = await post('mirá', [first], clientId);
  assert.deepEqual([repeated.status, repeated.body.seq], [200, sent.body.seq]);
  assert.equal((await post('mirá', [second], clientId)).status, 409);
  assert.equal((await post('mirá', [], clientId)).status, 409);
  assert.equal(events('message').filter(({ author }) => author === 'human').length, 1);
  assert.equal((await post('otra', [second])).status, 201);
});

test('un mensaje lleva sus imágenes, que se sirven con cabeceras seguras', async (t) => {
  const { app, host, rooms, upload, post, fetchImage, events } = await setUpImages(t);
  const { body: image } = await upload(JPEG, 'image/jpeg');
  assert.equal((await fetchImage(image.id)).statusCode, 404);

  const { status, body: event } = await post('   ', [image.id]);
  assert.equal(status, 201);
  assert.deepEqual(event.attachments, [{ id: image.id, mime: 'image/jpeg', bytes: JPEG.length }]);
  assert.deepEqual(events('message').at(-1)!.attachments, event.attachments);

  const served = await fetchImage(image.id);
  assert.equal(served.statusCode, 200);
  assert.deepEqual(served.rawPayload, JPEG);
  assert.equal(served.headers['content-type'], 'image/jpeg');
  assert.equal(served.headers['x-content-type-options'], 'nosniff');
  assert.equal(served.headers['content-security-policy'], "default-src 'none', frame-ancestors 'none'");
  assert.equal(served.headers['x-frame-options'], 'DENY');
  assert.equal((await fetchImage('nada')).statusCode, 404);

  const other = rooms.create('Otra');
  const fromOther = await app.inject({ method: 'GET', url: `/api/rooms/${other.id}/attachments/${image.id}`, headers: { host } });
  assert.equal(fromOther.statusCode, 404);
});

test('una imagen no se envía dos veces, ni en otra sala, ni de a más de cuatro', async (t) => {
  const { rooms, room, upload, post } = await setUpImages(t);
  assert.equal((await post('  ')).status, 400);
  const ids: string[] = [];
  for (let index = 0; index < 5; index++) ids.push((await upload(PNG)).body.id);
  assert.throws(() => rooms.attachments.claim(room.id, 'system', [ids[1]!]), /ya no se puede enviar/);
  assert.equal((await post('muchas', ids)).status, 400);
  assert.equal((await post('repetida', [ids[0]!, ids[0]!])).status, 400);

  const other = rooms.create('Otra');
  const foreign = (await upload(GIF, 'image/gif', other.id)).body.id;
  assert.equal((await post('ajena', [foreign])).status, 409);
  assert.equal((await post('no existe', ['nada'])).status, 409);

  assert.equal((await post('primera', [ids[0]!])).status, 201);
  assert.equal((await post('de nuevo', [ids[0]!])).status, 409);
});

test('un agente ve como imagen lo adjuntado hasta donde empezó su turno, y nada de otra sala', async (t) => {
  const { adapter, addAgent, rooms, upload, post, ended } = await setUpImages(t);
  addAgent('Ana');
  const { body: before } = await upload(PNG);
  const { body: later } = await upload(GIF);
  const other = rooms.create('Otra');
  const foreign = rooms.attachments.store(other.id, 'human', WEBP);
  rooms.postMessage({ roomId: other.id, author: 'human', body: 'otra', attachments: [foreign.id] });
  const seen: Json[] = [];
  let finished: { call: (tool: string, args: Json) => Promise<Json> } | undefined;
  adapter.scripts.push(async (turn) => {
    finished = turn;
    await post('después', [later.id]);
    for (const id of [before.id, later.id, foreign.id, 'nada']) seen.push(await turn.call('attachment_get', { id }));
    await turn.say('listo');
  });
  await post('@Ana mirá', [before.id]);
  await ended(1);

  assert.deepEqual(seen[0], { image: { type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' } });
  for (const answer of seen.slice(1)) assert.match(answer.error, /no existe/);
  assert.deepEqual(await finished!.call('attachment_get', { id: before.id }), { status: 401 });
  const { prompt } = adapter.turns[0]!.request;
  assert.ok(prompt.includes(JSON.stringify({ attachments: [{ id: before.id, mime: 'image/png', bytes: PNG.length }] }).slice(1, -1)));
  assert.match(prompt, /attachment_get/);
});

async function callExternal(origin: string, tool: string, args: Json, token?: string): Promise<Json> {
  const response = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
  });
  const text = await response.text();
  const { content, isError } = JSON.parse(text.startsWith('{') ? text : /^data: (\{.*)$/m.exec(text)![1]!).result;
  if (isError) return { error: content[0].text };
  return content[0].type === 'image' ? { image: content[0] } : JSON.parse(content[0].text);
}

test('un externo con key ve lo enviado hasta la pregunta de una ronda a ciegas, y solo si está en la sala', async (t) => {
  const { app, host, origin, adapter, addAgent, agents, rooms, room, upload, post, ended } = await setUpImages(t);
  addAgent('Ana');
  addAgent('Beto');
  const call = (tool: string, args: Json, token?: string) => callExternal(origin, tool, { room: room.id, ...args }, token);
  const { key } = await call('room_join', { name: 'Externo' });
  const external = agents.idByToken(key)!;
  const get = (id: string) => call('attachment_get', { key, id });

  const { body: unsent } = await upload(GIF);
  const { body: before } = await upload(PNG);
  assert.equal((await post('mirá', [before.id])).status, 201);
  const other = rooms.create('Otra');
  const foreign = rooms.attachments.store(other.id, 'human', WEBP);
  rooms.postMessage({ roomId: other.id, author: 'human', body: 'otra', attachments: [foreign.id] });

  assert.deepEqual(await get(before.id), { image: { type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' } });
  for (const id of [unsent.id, foreign.id, 'nada']) assert.match((await get(id)).error, /no existe/);
  const { key: otherKey } = await call('room_join', { name: 'Otro' });
  assert.equal((await call('attachment_get', { key: otherKey, id: before.id })).image.mimeType, 'image/png');
  assert.match((await call('attachment_get', { key: `${key}x`, id: before.id })).error, /no es válida/);
  const intruder = agents.create('Terminal').token;
  assert.match((await call('attachment_get', { key, id: before.id }, intruder)).error, /es de otro agente/);
  assert.match((await call('attachment_get', { id: before.id }, intruder)).error, /Todavía no entraste/);

  let release = () => {};
  adapter.scripts.push(async (turn) => {
    await new Promise<void>((resolve) => (release = resolve));
    await turn.say('mi opinión');
  });
  const payload = { body: 'opinen', clientId: crypto.randomUUID(), blind: true };
  await app.inject({ method: 'POST', url: `/api/rooms/${room.id}/messages`, headers: { host, origin }, payload });
  await until(() => adapter.turns.length === 1);
  const { body: during } = await upload(JPEG, 'image/jpeg');
  assert.equal((await post('mirá esto', [during.id])).status, 201);
  assert.match((await get(during.id)).error, /no existe/);
  assert.equal((await get(before.id)).image.mimeType, 'image/png');
  release();
  await ended(2);
  await until(() => rooms.find(room.id).blind === null);
  assert.equal((await get(during.id)).image.mimeType, 'image/jpeg');

  rooms.leave(room.id, external, 'human');
  assert.match((await get(before.id)).error, /Ya no estás en esa sala/);
});

test('cada agente tiene un tope de bytes de imágenes por ventana de 10 minutos, y la persona no', (t) => {
  const { db, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const { id } = rooms.create('Pruebas');
  const image = rooms.attachments.store(id, 'human', pngOf(4 * 1024 * 1024));
  rooms.postMessage({ roomId: id, author: 'human', body: 'grande', attachments: [image.id] });
  const read = (reader?: string, now?: number) => rooms.attachments.read(id, image.id, undefined, reader, now);

  for (let index = 0; index < Math.floor(MAX_DOWNLOAD_BYTES / image.bytes); index++) read('ana', 0);
  assert.throws(() => read('ana', 1000), /Pediste demasiadas imágenes seguidas/);
  assert.equal(read('beto', 1000).mime, 'image/png');
  assert.equal(read().mime, 'image/png');
  assert.equal(read('ana', DOWNLOAD_WINDOW_MS).mime, 'image/png');
});

test('al abrir se borran las imágenes que nunca se enviaron, y quedan las enviadas', (t) => {
  const dir = tempDir(t);
  const { db, rooms } = openRooms(dir);
  const { id } = rooms.create('Pruebas');
  const kept = rooms.attachments.store(id, 'human', WEBP);
  const old = rooms.attachments.store(id, 'human', PNG);
  const recent = rooms.attachments.store(id, 'human', GIF);
  rooms.postMessage({ roomId: id, author: 'human', body: 'mirá', attachments: [kept.id] });
  db.prepare(`UPDATE attachments SET created_at = '2000-01-01T00:00:00.000Z' WHERE id IN (?, ?)`).run(kept.id, old.id);
  db.close();

  const reopened = openRooms(dir);
  onEnd(t, () => reopened.db.close());
  const left = reopened.db.prepare('SELECT id FROM attachments ORDER BY id').all().map((row) => row.id);
  assert.deepEqual(left, [kept.id, recent.id].sort());
});
