import { open, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { MAX_IMAGE_BYTES, prepareImage, type PreparedImage } from './attachments.ts';
import { keyOf, revisionOf, type Changes, type Entry } from './changes.ts';
import { RequestError } from './errors.ts';
import { listFiles } from './git.ts';
import { LEFTOVER } from './publish.ts';
import { ENVELOPE_BYTES, fitText, MAX_RESPONSE_BYTES, sizeOf } from './response.ts';
import { requireNotBlind, requireOpen, type Rooms, type RepoAccess } from './rooms.ts';

export const MAX_FILE_BYTES = 1_000_000;
const MAX_TURN_BYTES = 200_000;
const MAX_LISTED = 1_000;
const MAX_MATCHES = 100;
const SEARCH_MS = 5_000;
const BATCH = 32;
const EXCERPT_CHARS = 200;

const EXCLUDED_SEGMENT = /^(\.git|\.ssh|\.aws|\.gnupg|salas-data)$/i;
const ENV_FILE = /^\.env(\..*)?$|\.env$/i;
const ENV_EXAMPLE = /^\.env\.(example|sample|template)$/i;
const SECRET_FILE =
  /\.(pem|key|pfx|p12|jks|keystore|kdbx|ppk)$|^id_(rsa|dsa|ecdsa|ed25519)|^(\.npmrc|\.netrc|_netrc|\.pypirc|\.git-credentials|credentials|credentials\.json|secrets\.json)$/i;

const NOT_READABLE = 'Ese archivo no existe o no se puede leer desde la sala. Usá repo_list para ver cuáles hay.';

type FileReading = { bytes: Uint8Array } | { problem: string };
type Entries = Map<string, Entry>;

interface Range {
  path: string;
  from_line?: number | undefined;
}

interface Scope {
  path?: string | undefined;
  cursor?: string | undefined;
}

interface Match {
  path: string;
  line: number;
  text: string;
}

export const asRepoPath = (path: string) => path.replaceAll('\\', '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');

export function isExcluded(path: string): boolean {
  return path
    .split('/')
    .some(
      (name) =>
        LEFTOVER.test(name) ||
        EXCLUDED_SEGMENT.test(name) ||
        SECRET_FILE.test(name) ||
        (ENV_FILE.test(name) && !ENV_EXAMPLE.test(name)),
    );
}

async function resolvesTo(root: string, path: string): Promise<string | null> {
  const real = await realpath(join(root, path));
  const actual = relative(root, real).replaceAll(sep, '/');
  return actual.toLowerCase() === path.toLowerCase() ? real : null;
}

export const openHooks = { afterOpen: (): Promise<void> | void => {} };

// Exigir la misma ruta descarta enlaces y junctions; el enlace duro solo se nota en nlink.
// Límite conocido: mirar la ruta antes y después de abrir, y que el archivo sea el mismo, achica la ventana
// para cambiar una carpeta por una junction, pero no la cierra. Cerrarla pide la ruta real del handle
// (GetFinalPathNameByHandle), que Node no expone sin código nativo.
export async function openListed(root: string, path: string) {
  const real = await resolvesTo(root, path);
  if (!real) return null;
  const file = await open(real, 'r');
  const same = async () => {
    const stats = await file.stat({ bigint: true });
    if (!stats.isFile() || stats.nlink !== 1n || stats.ino === 0n) return null;
    await openHooks.afterOpen();
    const again = await resolvesTo(root, path);
    const named = again && (await stat(again, { bigint: true }));
    return named && named.dev === stats.dev && named.ino === stats.ino ? stats : null;
  };
  const stats = await same().catch(() => null);
  if (stats) return { file, size: Number(stats.size) };
  await file.close();
  return null;
}

async function isReadable(root: string, path: string): Promise<boolean> {
  const opened = await openListed(root, path).catch(() => null);
  await opened?.file.close();
  return opened !== null;
}

async function readListed(root: string, path: string): Promise<FileReading> {
  const opened = await openListed(root, path).catch(() => null);
  if (!opened) return { problem: NOT_READABLE };
  try {
    if (opened.size > MAX_FILE_BYTES) return { problem: 'El archivo es demasiado grande: supera 1 MB.' };
    const bytes = await opened.file.readFile();
    if (bytes.includes(0)) return { problem: 'El archivo no es de texto.' };
    return { bytes };
  } catch {
    return { problem: NOT_READABLE };
  } finally {
    await opened.file.close();
  }
}

// El tamaño se mira con el archivo ya abierto, y se lee con tope: si cambió después de verlo, no entra entero.
async function readImageFile(root: string, path: string, afford: (size: number) => void): Promise<Uint8Array> {
  const opened = await openListed(root, path).catch(() => null);
  if (!opened) throw new RequestError(404, NOT_READABLE);
  try {
    if (opened.size > MAX_IMAGE_BYTES) throw new RequestError(413, `${path} pasa de 5 MB.`);
    afford(opened.size);
    const buffer = Buffer.alloc(MAX_IMAGE_BYTES + 1);
    let filled = 0;
    while (filled < buffer.length) {
      const { bytesRead } = await opened.file.read(buffer, filled, buffer.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    if (filled > MAX_IMAGE_BYTES) throw new RequestError(413, `${path} pasa de 5 MB.`);
    return Uint8Array.prototype.slice.call(buffer, 0, filled);
  } finally {
    await opened.file.close();
  }
}

async function readCurrent(root: string, path: string, entries: Entries): Promise<FileReading> {
  const content = entries.get(keyOf(path))?.content;
  return content ? { bytes: content } : readListed(root, path);
}

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function within(paths: string[], folder: string | undefined): string[] {
  const prefix = asRepoPath(folder ?? '').toLowerCase();
  if (prefix === '' || prefix === '.') return paths;
  const found = paths.filter((path) => `${path.toLowerCase()}/`.startsWith(`${prefix}/`));
  if (found.length === 0) throw new RequestError(404, 'No hay archivos que se puedan leer en esa ruta.');
  return found;
}

function excerpt(line: string, index: number): string {
  const start = Math.max(0, Math.min(index - 60, line.length - EXCERPT_CHARS));
  const text = line.slice(start, start + EXCERPT_CHARS);
  return `${start > 0 ? '…' : ''}${text}${start + EXCERPT_CHARS < line.length ? '…' : ''}`;
}

function parseSearchCursor(cursor: string | undefined): { path: string; line: number } | null {
  if (cursor === undefined) return null;
  const parts = /^(\d+):(.+)$/s.exec(cursor);
  if (!parts) throw new RequestError(400, 'Ese cursor no es válido.');
  return { line: Number(parts[1]), path: parts[2]! };
}

export class Repos {
  readonly #rooms: Rooms;
  readonly #changes: Changes;

  constructor(rooms: Rooms, changes: Changes) {
    this.#rooms = rooms;
    this.#changes = changes;
  }

  requireEditable(turn: RepoAccess): string {
    requireOpen(turn);
    requireNotBlind(turn);
    const { repo, editor } = this.#rooms.find(turn.roomId);
    if (!repo || editor !== turn.agentId) throw new RequestError(409, 'No podés editar el repo: la persona no te eligió para eso.');
    return repo;
  }

  requireReadable(turn: RepoAccess): void {
    requireOpen(turn);
    if (!this.#rooms.find(turn.roomId).repo) throw new RequestError(409, 'Esta sala no tiene un repo asociado.');
  }

  async open(turn: RepoAccess, root: string, requested: string) {
    const entries = this.#changes.entries(turn.roomId);
    const wanted = keyOf(asRepoPath(requested));
    const path = (await this.#paths(root, entries)).find((listed) => keyOf(listed) === wanted);
    if (!path) throw new RequestError(404, NOT_READABLE);
    const reading = await readCurrent(root, path, entries);
    if ('problem' in reading) throw new RequestError(409, reading.problem);
    return { path, bytes: reading.bytes, entry: entries.get(wanted) };
  }

  // No suman al tope de lectura del turno: una sola imagen lo agotaría. Las limita el tope de subidas,
  // que afford mira con lo acumulado antes de leer cada archivo.
  async images(turn: RepoAccess, requested: string[], afford: (bytes: number) => void): Promise<{ repo: string; images: PreparedImage[] }> {
    requireOpen(turn);
    const { repo } = this.#rooms.find(turn.roomId);
    if (!repo) throw new RequestError(409, 'Esta sala no tiene un repo asociado: no podés adjuntar imágenes.');
    const wanted = requested.map((path) => keyOf(asRepoPath(path)));
    if (new Set(wanted).size !== wanted.length) throw new RequestError(400, 'Una imagen está repetida.');
    const entries = this.#changes.entries(turn.roomId);
    const paths = await this.#paths(repo, entries);
    const images: PreparedImage[] = [];
    let total = 0;
    for (const key of wanted) {
      const path = paths.find((listed) => keyOf(listed) === key);
      if (!path) throw new RequestError(404, NOT_READABLE);
      const pending = entries.get(key)?.content;
      if (pending) afford(total + pending.length);
      const data = pending ?? (await readImageFile(repo, path, (size) => afford(total + size)));
      total += data.length;
      try {
        images.push(prepareImage(data));
      } catch (error) {
        if (error instanceof RequestError) throw new RequestError(error.statusCode, `${path}: ${error.message}`);
        throw error;
      }
      if (turn.id) turn.repoFiles.add(path);
    }
    return { repo, images };
  }

  list(turn: RepoAccess, { path: folder, cursor }: Scope) {
    return this.#deliver(turn, async (root, check) => {
      const entries = this.#changes.entries(turn.roomId);
      const paths = within(await this.#paths(root, entries), folder);
      const pending = paths.filter((path) => cursor === undefined || path > cursor);
      const files: string[] = [];
      let size = ENVELOPE_BYTES;
      for (let start = 0; start < pending.length; start += BATCH) {
        const batch = pending.slice(start, start + BATCH);
        const readable = await Promise.all(batch.map((path) => entries.has(keyOf(path)) || isReadable(root, path)));
        check();
        for (const path of batch.filter((_, index) => readable[index])) {
          size += sizeOf(path) + 1;
          if (files.length === MAX_LISTED || size > MAX_RESPONSE_BYTES) {
            return { files, has_more: true, next_cursor: files.at(-1)! };
          }
          files.push(path);
        }
      }
      return { files, has_more: false };
    });
  }

  read(turn: RepoAccess, { path: requested, from_line: from = 1 }: Range) {
    return this.#deliver(turn, async (root) => {
      const { path, bytes } = await this.open(turn, root, requested);
      const { editor } = this.#rooms.find(turn.roomId);
      const lines = decode(bytes).split(/\r?\n/);
      if (from > lines.length) throw new RequestError(400, `El archivo tiene ${lines.length} líneas.`);
      const taken: string[] = [];
      let free = MAX_RESPONSE_BYTES - ENVELOPE_BYTES - sizeOf(path);
      let cut = false;
      for (const line of lines.slice(from - 1)) {
        const size = sizeOf(line);
        if (size > free) {
          if (taken.length > 0) break;
          taken.push(fitText(line, free));
          cut = true;
          break;
        }
        taken.push(line);
        free -= size;
      }
      const next = from + taken.length;
      if (turn.id) turn.repoFiles.add(path);
      return {
        path,
        ...(editor === turn.agentId && { revision: revisionOf(bytes) }),
        from_line: from,
        total_lines: lines.length,
        content: taken.join('\n'),
        ...(cut && { note: `La línea ${from} es demasiado larga: va solo el comienzo y el resto no se puede leer.` }),
        has_more: next <= lines.length,
        ...(next <= lines.length && { next_line: next }),
      };
    });
  }

  search(turn: RepoAccess, { query, path: folder, cursor }: Scope & { query: string }) {
    return this.#deliver(turn, async (root, check) => {
      const from = parseSearchCursor(cursor);
      const entries = this.#changes.entries(turn.roomId);
      const pending = within(await this.#paths(root, entries), folder).filter((path) => !from || path >= from.path);
      const needle = query.toLowerCase();
      const deadline = performance.now() + SEARCH_MS;
      const matches: Match[] = [];
      let size = ENVELOPE_BYTES;
      let skipped = 0;
      const partial = (next: string, note?: string) => ({
        matches,
        has_more: true,
        next_cursor: next,
        ...(note && { note }),
        ...(skipped > 0 && { skipped_files: skipped }),
      });

      for (let start = 0; start < pending.length; start += BATCH) {
        if (start > 0 && performance.now() > deadline) {
          return partial(`0:${pending[start]}`, 'La búsqueda tardó demasiado y quedó incompleta. Seguí con next_cursor.');
        }
        const batch = pending.slice(start, start + BATCH);
        const readings = await Promise.all(batch.map((path) => readCurrent(root, path, entries)));
        check();
        for (const [index, reading] of readings.entries()) {
          if ('problem' in reading) {
            skipped++;
            continue;
          }
          const path = batch[index]!;
          const text = decode(reading.bytes);
          if (!text.toLowerCase().includes(needle)) continue;
          const after = from?.path === path ? from.line : 0;
          for (const [position, line] of text.split(/\r?\n/).entries()) {
            const found = position < after ? -1 : line.toLowerCase().indexOf(needle);
            if (found === -1) continue;
            const match = { path, line: position + 1, text: excerpt(line, found) };
            size += sizeOf(match) + 1;
            if (matches.length === MAX_MATCHES || size > MAX_RESPONSE_BYTES) return partial(`${position}:${path}`);
            matches.push(match);
            if (turn.id) turn.repoFiles.add(path);
          }
        }
      }
      return { matches, has_more: false, ...(skipped > 0 && { skipped_files: skipped }) };
    });
  }

  async #paths(root: string, entries: Entries): Promise<string[]> {
    const listed = (await listFiles(root)).filter((path) => !isExcluded(path) && !entries.has(keyOf(path)));
    const own = [...entries.values()].flatMap(({ path, content }) => (content ? [path] : []));
    return own.length === 0 ? listed : [...listed, ...own].sort();
  }

  #authorize(turn: RepoAccess): string {
    requireOpen(turn);
    const { repo } = this.#rooms.find(turn.roomId);
    if (!repo) throw new RequestError(409, 'Esta sala no tiene un repo asociado.');
    if (turn.id && turn.repoBytes >= MAX_TURN_BYTES) {
      throw new RequestError(409, `Llegaste al máximo de lectura del repo en ${turn.id ? 'este turno' : 'esta ronda'}. Respondé con lo que ya leíste.`);
    }
    return repo;
  }

  // El permiso se revisa también después de leer: la persona pudo quitar el repo mientras tanto.
  async #deliver<T>(turn: RepoAccess, work: (root: string, check: () => void) => Promise<T>): Promise<T> {
    const root = this.#authorize(turn);
    if (!turn.id) this.#rooms.beforeExternalRead(turn.roomId, turn.agentId);
    const check = () => {
      if (this.#authorize(turn) !== root) throw new RequestError(409, 'El repo de la sala cambió.');
    };
    const result = await work(root, check);
    check();
    const bytes = sizeOf(result);
    if (!turn.id) this.#rooms.prepareExternalCharge(turn.roomId, turn.agentId, 'repo_read', bytes)();
    turn.repoBytes += bytes;
    return result;
  }
}
