import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { crc32 } from 'node:zlib';
import type { Attachment, ImageMime } from '../shared/types.ts';
import { RequestError } from './errors.ts';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS = 4;
export const MAX_IMAGE_SIDE = 8000;
const MAX_FRAMES = 1000;
const MAX_STORED_BYTES = 1024 ** 3;
const UNSENT_TTL_MS = 24 * 60 * 60 * 1000;
export const DOWNLOAD_WINDOW_MS = 10 * 60 * 1000;
export const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

interface Size {
  width: number;
  height: number;
}

const startsWith = (data: Uint8Array, bytes: number[], offset = 0) =>
  data.length >= offset + bytes.length && bytes.every((byte, index) => data[offset + index] === byte);

const endsWith = (data: Uint8Array, bytes: number[]) => startsWith(data, bytes, data.length - bytes.length);

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

const u16be = (data: Uint8Array, at: number) => (data[at]! << 8) | data[at + 1]!;
const u16le = (data: Uint8Array, at: number) => data[at]! | (data[at + 1]! << 8);
const u24le = (data: Uint8Array, at: number) => data[at]! | (data[at + 1]! << 8) | (data[at + 2]! << 16);
const u32be = (data: Uint8Array, at: number) => u16be(data, at) * 0x10000 + u16be(data, at + 2);
const u32le = (data: Uint8Array, at: number) => u16le(data, at) + u16le(data, at + 2) * 0x10000;

// Lo que ocupa la imagen con todos sus cuadros: un cuadro corrido fuera del lienzo también cuenta.
class Extent {
  width: number;
  height: number;
  frames = 0;

  constructor({ width, height }: Size) {
    this.width = width;
    this.height = height;
  }

  frame(left: number, top: number, width: number, height: number): boolean {
    if (++this.frames > MAX_FRAMES) throw new RequestError(413, `La animación tiene más de ${MAX_FRAMES} cuadros.`);
    this.width = Math.max(this.width, left + width);
    this.height = Math.max(this.height, top + height);
    return width > 0 && height > 0;
  }
}

// El CRC no ve un bloque que falta entero: por eso se exigen IHDR al principio, algún IDAT y el IEND vacío al final.
function pngSize(data: Uint8Array): Size | null {
  if (data.length < 45 || u32be(data, 8) !== 13 || !startsWith(data, ascii('IHDR'), 12)) return null;
  const extent = new Extent({ width: u32be(data, 16), height: u32be(data, 20) });
  let hasData = false;
  let at = 8;
  while (at + 12 <= data.length) {
    const length = u32be(data, at);
    const end = at + 12 + length;
    if (end > data.length || crc32(data.subarray(at + 4, end - 4)) !== u32be(data, end - 4)) return null;
    if (startsWith(data, ascii('IDAT'), at + 4)) hasData = true;
    if (startsWith(data, ascii('fcTL'), at + 4)) {
      if (end - at < 38) return null;
      const fits = extent.frame(u32be(data, at + 24), u32be(data, at + 28), u32be(data, at + 16), u32be(data, at + 20));
      if (!fits) return null;
    }
    if (startsWith(data, ascii('IEND'), at + 4)) return end === data.length && length === 0 && hasData ? extent : null;
    at = end;
  }
  return null;
}

function skipSubBlocks(data: Uint8Array, at: number): number | null {
  while (at < data.length) {
    const length = data[at]!;
    at += 1 + length;
    if (length === 0) return at;
  }
  return null;
}

const colorTable = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0);

function gifSize(data: Uint8Array): Size | null {
  if (data.length < 13) return null;
  const extent = new Extent({ width: u16le(data, 6), height: u16le(data, 8) });
  let at: number | null = 13 + colorTable(data[10]!);
  while (at !== null && at < data.length) {
    const block = data[at]!;
    if (block === 0x3b) return at === data.length - 1 && extent.frames > 0 ? extent : null;
    if (block === 0x21) {
      at = skipSubBlocks(data, at + 2);
      continue;
    }
    if (block !== 0x2c || at + 11 > data.length) return null;
    if (!extent.frame(u16le(data, at + 1), u16le(data, at + 3), u16le(data, at + 5), u16le(data, at + 7))) return null;
    at = skipSubBlocks(data, at + 10 + colorTable(data[at + 9]!) + 1);
  }
  return null;
}

function firstWebpChunkSize(data: Uint8Array): Size | null {
  if (startsWith(data, ascii('VP8 '), 12)) {
    if (!startsWith(data, [0x9d, 0x01, 0x2a], 23)) return null;
    return { width: u16le(data, 26) & 0x3fff, height: u16le(data, 28) & 0x3fff };
  }
  if (startsWith(data, ascii('VP8L'), 12)) {
    if (data[20] !== 0x2f) return null;
    const [a, b, c, d] = [data[21]!, data[22]!, data[23]!, data[24]!];
    return { width: 1 + (a | ((b & 0x3f) << 8)), height: 1 + ((b >> 6) | (c << 2) | ((d & 0x0f) << 10)) };
  }
  if (startsWith(data, ascii('VP8X'), 12)) return { width: 1 + u24le(data, 24), height: 1 + u24le(data, 27) };
  return null;
}

function webpSize(data: Uint8Array): Size | null {
  if (data.length < 30 || u32le(data, 4) + 8 !== data.length) return null;
  const size = firstWebpChunkSize(data);
  if (!size) return null;
  const extent = new Extent(size);
  let hasImage = false;
  let at = 12;
  while (at < data.length) {
    if (at + 8 > data.length) return null;
    const length = u32le(data, at + 4);
    const end = at + 8 + length + (length % 2);
    if (end > data.length) return null;
    if (startsWith(data, ascii('VP8 '), at) || startsWith(data, ascii('VP8L'), at)) hasImage = true;
    if (startsWith(data, ascii('ANMF'), at)) {
      if (length < 16) return null;
      extent.frame(2 * u24le(data, at + 8), 2 * u24le(data, at + 11), 1 + u24le(data, at + 14), 1 + u24le(data, at + 17));
      hasImage = true;
    }
    at = end;
  }
  return hasImage ? extent : null;
}

// Recorre los segmentos hasta el que declara el tamaño (SOF). Un JPEG cortado no termina en EOI.
function jpegSize(data: Uint8Array): Size | null {
  if (!endsWith(data, [0xff, 0xd9])) return null;
  let at = 2;
  while (at + 4 <= data.length) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1]!;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) return at + 9 <= data.length ? { height: u16be(data, at + 5), width: u16be(data, at + 7) } : null;
    at += 2 + u16be(data, at + 2);
  }
  return null;
}

const FORMATS: { mime: ImageMime; matches: (data: Uint8Array) => boolean; size: (data: Uint8Array) => Size | null }[] = [
  { mime: 'image/png', matches: (data) => startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), size: pngSize },
  { mime: 'image/jpeg', matches: (data) => startsWith(data, [0xff, 0xd8, 0xff]), size: jpegSize },
  { mime: 'image/gif', matches: (data) => startsWith(data, ascii('GIF87a')) || startsWith(data, ascii('GIF89a')), size: gifSize },
  { mime: 'image/webp', matches: (data) => startsWith(data, ascii('RIFF')) && startsWith(data, ascii('WEBP'), 8), size: webpSize },
];

const formatOf = (data: Uint8Array) => FORMATS.find(({ matches }) => matches(data));

export function detectImage(data: Uint8Array): ImageMime | null {
  return formatOf(data)?.mime ?? null;
}

export function requireImage(data: Uint8Array, declared?: string): ImageMime {
  if (data.length === 0) throw new RequestError(400, 'La imagen está vacía.');
  if (data.length > MAX_IMAGE_BYTES) throw new RequestError(413, 'La imagen pasa de 5 MB.');
  const format = formatOf(data);
  if (!format) throw new RequestError(415, 'Solo se aceptan imágenes PNG, JPEG, WEBP o GIF.');
  if (declared !== undefined && declared !== format.mime) {
    throw new RequestError(415, `La imagen es ${format.mime}, no ${declared}.`);
  }
  const size = format.size(data);
  if (!size || size.width === 0 || size.height === 0) throw new RequestError(415, 'La imagen está dañada o incompleta.');
  if (size.width > MAX_IMAGE_SIDE || size.height > MAX_IMAGE_SIDE) {
    throw new RequestError(413, `La imagen mide ${size.width}×${size.height}: el máximo es ${MAX_IMAGE_SIDE} píxeles por lado.`);
  }
  return format.mime;
}

export interface PreparedImage extends Attachment {
  sha256: string;
  data: Uint8Array;
}

export function prepareImage(data: Uint8Array): PreparedImage {
  const mime = requireImage(data);
  const sha256 = createHash('sha256').update(data).digest('hex');
  return { id: randomUUID(), mime, bytes: data.length, sha256, data };
}

// Ventana fija por agente, en memoria: al reiniciar la app vuelve a cero.
class Quota {
  readonly #windows = new Map<string, { start: number; bytes: number }>();
  readonly #max: number;
  readonly #message: string;

  constructor(max: number, message: string) {
    this.#max = max;
    this.#message = message;
  }

  #window(agentId: string, now: number) {
    for (const [id, { start }] of this.#windows) if (now - start >= DOWNLOAD_WINDOW_MS) this.#windows.delete(id);
    return this.#windows.get(agentId) ?? { start: now, bytes: 0 };
  }

  require(agentId: string, bytes: number, now: number): void {
    if (this.#window(agentId, now).bytes + bytes > this.#max) throw new RequestError(429, this.#message);
  }

  add(agentId: string, bytes: number, now: number): void {
    const window = this.#window(agentId, now);
    window.bytes += bytes;
    this.#windows.set(agentId, window);
  }

  charge(agentId: string, bytes: number, now: number): void {
    this.require(agentId, bytes, now);
    this.add(agentId, bytes, now);
  }
}

export class Attachments {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  store(roomId: string, author: string, data: Uint8Array, declared?: string): Attachment {
    const mime = requireImage(data, declared);
    this.pruneUnsent();
    const { total } = this.#db.prepare('SELECT COALESCE(SUM(bytes), 0) AS total FROM attachments').get() as { total: number };
    if (total + data.length > MAX_STORED_BYTES) {
      throw new RequestError(409, 'Se llenó el espacio para imágenes de Salas (1 GB). No se guardó.');
    }
    const id = randomUUID();
    const sha256 = createHash('sha256').update(data).digest('hex');
    this.#db
      .prepare(
        `INSERT INTO attachments (id, room_id, uploaded_by, mime, bytes, sha256, data, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, roomId, author, mime, data.length, sha256, data, new Date().toISOString());
    return { id, mime, bytes: data.length };
  }

  // Dentro de la transacción del mensaje: si el mensaje no se guarda, los adjuntos siguen libres.
  claim(roomId: string, author: string, ids: string[]): Attachment[] {
    if (ids.length > MAX_ATTACHMENTS) throw new RequestError(400, `Hasta ${MAX_ATTACHMENTS} imágenes por mensaje.`);
    if (new Set(ids).size !== ids.length) throw new RequestError(400, 'Una imagen está repetida.');
    return ids.map((id) => {
      const row = this.#db
        .prepare('SELECT mime, bytes FROM attachments WHERE id = ? AND room_id = ? AND uploaded_by = ? AND event_seq IS NULL')
        .get(id, roomId, author) as { mime: ImageMime; bytes: number } | undefined;
      if (!row) throw new RequestError(409, 'Una de las imágenes ya no se puede enviar. Volvé a adjuntarla.');
      return { id, ...row };
    });
  }

  attach(ids: string[], seq: number): void {
    const update = this.#db.prepare('UPDATE attachments SET event_seq = ? WHERE id = ?');
    for (const id of ids) update.run(seq, id);
  }

  // upTo: el último evento que puede ver quien pide. Lo que todavía no se envió no lo ve nadie.
  read(roomId: string, id: string, upTo = Number.MAX_SAFE_INTEGER, reader?: string, now = Date.now()): { mime: ImageMime; data: Uint8Array } {
    const found = this.#db
      .prepare('SELECT mime, bytes FROM attachments WHERE id = ? AND room_id = ? AND event_seq IS NOT NULL AND event_seq <= ?')
      .get(id, roomId, upTo) as { mime: ImageMime; bytes: number } | undefined;
    if (!found) throw new RequestError(404, 'Esa imagen no existe en esta sala.');
    if (reader !== undefined) this.#downloads.charge(reader, found.bytes, now);
    const { data } = this.#db.prepare('SELECT data FROM attachments WHERE id = ?').get(id) as { data: Uint8Array };
    return { mime: found.mime, data };
  }

  readonly #downloads = new Quota(MAX_DOWNLOAD_BYTES, 'Pediste demasiadas imágenes seguidas. Esperá unos minutos.');
  readonly #uploads = new Quota(MAX_UPLOAD_BYTES, 'Mandaste demasiadas imágenes seguidas. Esperá unos minutos.');

  requireUpload(agentId: string, bytes: number, now = Date.now()): void {
    this.#uploads.require(agentId, bytes, now);
  }

  // Después del COMMIT: el contador está en memoria y un rollback no lo devolvería.
  chargeUpload(agentId: string, bytes: number, now = Date.now()): void {
    this.#uploads.add(agentId, bytes, now);
  }

  // Un agente publica imágenes ya leídas: se guardan con el mensaje, en su misma transacción.
  saveSent(roomId: string, author: string, images: PreparedImage[], seq: number, now = Date.now()): void {
    const size = images.reduce((sum, { bytes }) => sum + bytes, 0);
    this.#uploads.require(author, size, now);
    this.pruneUnsent(now);
    const { total } = this.#db.prepare('SELECT COALESCE(SUM(bytes), 0) AS total FROM attachments').get() as { total: number };
    if (total + size > MAX_STORED_BYTES) {
      throw new RequestError(409, 'Se llenó el espacio para imágenes de Salas (1 GB). No se publicó.');
    }
    const insert = this.#db.prepare(
      `INSERT INTO attachments (id, room_id, uploaded_by, mime, bytes, sha256, data, event_seq, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const createdAt = new Date(now).toISOString();
    for (const { id, mime, bytes, sha256, data } of images) insert.run(id, roomId, author, mime, bytes, sha256, data, seq, createdAt);
  }

  hashesOf(ids: string[]): string[] {
    const select = this.#db.prepare('SELECT sha256 FROM attachments WHERE id = ?');
    return ids.map((id) => (select.get(id)?.sha256 as string | undefined) ?? '');
  }

  pruneUnsent(now = Date.now()): void {
    const before = new Date(now - UNSENT_TTL_MS).toISOString();
    this.#db.prepare('DELETE FROM attachments WHERE event_seq IS NULL AND created_at < ?').run(before);
  }
}
