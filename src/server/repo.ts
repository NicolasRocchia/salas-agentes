import { open, realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { RequestError } from './errors.ts';
import { listFiles } from './git.ts';
import { ENVELOPE_BYTES, fitText, MAX_RESPONSE_BYTES, sizeOf } from './response.ts';
import { requireOpen, type Rooms, type Turn } from './rooms.ts';

const MAX_FILE_BYTES = 1_000_000;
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

type FileReading = { text: string } | { problem: string };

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

const asRepoPath = (path: string) => path.replaceAll('\\', '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');

export function isExcluded(path: string): boolean {
  return path
    .split('/')
    .some(
      (name) =>
        EXCLUDED_SEGMENT.test(name) || SECRET_FILE.test(name) || (ENV_FILE.test(name) && !ENV_EXAMPLE.test(name)),
    );
}

// Exigir la misma ruta descarta enlaces y junctions; el enlace duro solo se nota en nlink.
async function openListed(root: string, path: string) {
  const real = await realpath(join(root, path));
  const actual = relative(root, real).replaceAll(sep, '/');
  if (actual.toLowerCase() !== path.toLowerCase()) return null;
  const file = await open(real, 'r');
  const stats = await file.stat();
  if (stats.isFile() && stats.nlink === 1) return { file, size: stats.size };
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
    return { text: decode(bytes) };
  } catch {
    return { problem: NOT_READABLE };
  } finally {
    await opened.file.close();
  }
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

  constructor(rooms: Rooms) {
    this.#rooms = rooms;
  }

  list(turn: Turn, { path: folder, cursor }: Scope) {
    return this.#deliver(turn, async (root, check) => {
      const pending = within(await this.#paths(root), folder).filter((path) => cursor === undefined || path > cursor);
      const files: string[] = [];
      let size = ENVELOPE_BYTES;
      for (let start = 0; start < pending.length; start += BATCH) {
        const batch = pending.slice(start, start + BATCH);
        const readable = await Promise.all(batch.map((path) => isReadable(root, path)));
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

  read(turn: Turn, { path: requested, from_line: from = 1 }: Range) {
    return this.#deliver(turn, async (root) => {
      const wanted = asRepoPath(requested).toLowerCase();
      const path = (await this.#paths(root)).find((listed) => listed.toLowerCase() === wanted);
      if (!path) throw new RequestError(404, NOT_READABLE);
      const reading = await readListed(root, path);
      if ('problem' in reading) throw new RequestError(409, reading.problem);

      const lines = reading.text.split(/\r?\n/);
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
      turn.repoFiles.add(path);
      return {
        path,
        from_line: from,
        total_lines: lines.length,
        content: taken.join('\n'),
        ...(cut && { note: `La línea ${from} es demasiado larga: va solo el comienzo y el resto no se puede leer.` }),
        has_more: next <= lines.length,
        ...(next <= lines.length && { next_line: next }),
      };
    });
  }

  search(turn: Turn, { query, path: folder, cursor }: Scope & { query: string }) {
    return this.#deliver(turn, async (root, check) => {
      const from = parseSearchCursor(cursor);
      const pending = within(await this.#paths(root), folder).filter((path) => !from || path >= from.path);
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
        const readings = await Promise.all(batch.map((path) => readListed(root, path)));
        check();
        for (const [index, reading] of readings.entries()) {
          if ('problem' in reading) {
            skipped++;
            continue;
          }
          const path = batch[index]!;
          if (!reading.text.toLowerCase().includes(needle)) continue;
          const after = from?.path === path ? from.line : 0;
          for (const [position, line] of reading.text.split(/\r?\n/).entries()) {
            const found = position < after ? -1 : line.toLowerCase().indexOf(needle);
            if (found === -1) continue;
            const match = { path, line: position + 1, text: excerpt(line, found) };
            size += sizeOf(match) + 1;
            if (matches.length === MAX_MATCHES || size > MAX_RESPONSE_BYTES) return partial(`${position}:${path}`);
            matches.push(match);
            turn.repoFiles.add(path);
          }
        }
      }
      return { matches, has_more: false, ...(skipped > 0 && { skipped_files: skipped }) };
    });
  }

  async #paths(root: string): Promise<string[]> {
    return (await listFiles(root)).filter((path) => !isExcluded(path));
  }

  #authorize(turn: Turn): string {
    requireOpen(turn);
    const { repo } = this.#rooms.find(turn.roomId);
    if (!repo) throw new RequestError(409, 'Esta sala no tiene un repo asociado.');
    if (turn.repoBytes >= MAX_TURN_BYTES) {
      throw new RequestError(409, 'Llegaste al máximo de lectura del repo en este turno. Respondé con lo que ya leíste.');
    }
    return repo;
  }

  // El permiso se revisa también después de leer: la persona pudo quitar el repo mientras tanto.
  async #deliver<T>(turn: Turn, work: (root: string, check: () => void) => Promise<T>): Promise<T> {
    const root = this.#authorize(turn);
    const check = () => {
      if (this.#authorize(turn) !== root) throw new RequestError(409, 'El repo de la sala cambió.');
    };
    const result = await work(root, check);
    check();
    turn.repoBytes += sizeOf(result);
    return result;
  }
}
