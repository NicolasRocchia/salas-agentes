import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { diffLines } from '../shared/diff.ts';
import { isUnambiguous } from '../shared/unambiguous.ts';
import { keyOf, revisionOf, stateOf, type Changes } from './changes.ts';
import { RequestError } from './errors.ts';
import { isIgnored, isLink } from './git.ts';
import { LEFTOVER, resolveFolder } from './publish.ts';
import { asRepoPath, isExcluded, MAX_FILE_BYTES, type Repos } from './repo.ts';
import { ENVELOPE_BYTES, fitText, MAX_RESPONSE_BYTES } from './response.ts';
import type { RepoAccess } from './rooms.ts';

const MAX_PATH_CHARS = 240;
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)\s*(\.|$)/i;
const INVALID_SEGMENT = /[<>:"|?*]|^\s|[. ]$|^$/;

interface Change {
  path: string;
  reason: string;
}

const refuse = (message: string) => new RequestError(409, `No se guardó: ${message}`);

const withUnixLines = (text: string) => text.replaceAll('\r\n', '\n');

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw refuse('el archivo no está en UTF-8 y editarlo podría arruinar sus caracteres.');
  }
}

function encode(text: string): Uint8Array {
  if (text.includes('\0') || !text.isWellFormed()) throw refuse('el texto tiene caracteres que no son válidos.');
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MAX_FILE_BYTES) throw refuse('el archivo superaría 1 MB.');
  return bytes;
}

function replaceOnce(original: string, oldText: string, newText: string): string {
  const usesCrlf = original.includes('\r\n');
  if (usesCrlf && /(^|[^\r])\n/.test(original)) {
    throw refuse('el archivo mezcla finales de línea de Windows y de Unix.');
  }
  const text = withUnixLines(original);
  const wanted = withUnixLines(oldText);
  const at = text.indexOf(wanted);
  if (at === -1) throw refuse('old_text no está en el archivo. Copialo tal cual de repo_read.');
  if (text.indexOf(wanted, at + 1) !== -1) {
    throw refuse('old_text aparece más de una vez. Incluí más líneas de alrededor para que sea único.');
  }
  const edited = text.slice(0, at) + withUnixLines(newText) + text.slice(at + wanted.length);
  return usesCrlf ? edited.replaceAll('\n', '\r\n') : edited;
}

export class RepoEditor {
  readonly #repos: Repos;
  readonly #changes: Changes;

  constructor(repos: Repos, changes: Changes) {
    this.#repos = repos;
    this.#changes = changes;
  }

  async edit(turn: RepoAccess, change: Change & { revision: string; old_text: string; new_text: string }) {
    const found = await this.#open(turn, change.path, change.revision);
    const content = encode(replaceOnce(decode(found.bytes), change.old_text, change.new_text));
    if (Buffer.compare(content, found.bytes) === 0) throw refuse('el texto nuevo es igual al anterior.');
    this.#changes.record(turn, { ...found, content, reason: change.reason });
    return { path: found.path, revision: revisionOf(content) };
  }

  propose(turn: RepoAccess, message: string): void {
    this.#repos.requireEditable(turn);
    this.#changes.propose(turn, message);
  }

  async remove(turn: RepoAccess, change: Change & { revision: string }) {
    const found = await this.#open(turn, change.path, change.revision);
    decode(found.bytes);
    this.#changes.record(turn, { ...found, content: null, reason: change.reason });
    return { path: found.path, deleted: true };
  }

  async create(turn: RepoAccess, change: Change & { content: string }) {
    const root = this.#repos.requireEditable(turn);
    const requested = change.path.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
    const segments = requested.split('/');
    if (segments.some((name) => INVALID_SEGMENT.test(name) || !isUnambiguous(name) || RESERVED.test(name))) {
      throw refuse('la ruta tiene que ser relativa al repo y tener nombres válidos en Windows.');
    }
    if (isExcluded(requested)) throw refuse('ese archivo está excluido de la sala, como las claves y los .env.');
    if (join(root, requested).length > MAX_PATH_CHARS) throw refuse('la ruta es demasiado larga.');

    const folder = resolveFolder(root, dirname(requested));
    if (!folder) throw refuse('esa carpeta es un archivo, un enlace o no está dentro del repo.');
    const path = [folder.existing, ...folder.missing, segments.at(-1)!].filter(Boolean).join('/');
    const key = keyOf(path);
    const entries = this.#changes.entries(turn.roomId);
    const own = entries.get(key);
    const taken = own ? own.content !== null : lstatSync(join(root, path), { throwIfNoEntry: false }) !== undefined;
    if (taken) throw refuse('ese archivo ya existe. Leelo con repo_read y cambialo con repo_edit.');
    for (const [other, { content }] of entries) {
      if (content !== null && (other.startsWith(`${key}/`) || key.startsWith(`${other}/`))) {
        throw refuse('esa ruta choca con otro archivo creado en la sala.');
      }
    }
    if (await isIgnored(root, path)) throw refuse('Git ignora esa ruta.');

    const content = encode(withUnixLines(change.content));
    this.#changes.record(turn, {
      root,
      path: own?.path ?? path,
      base: null,
      seen: stateOf(own),
      content,
      reason: change.reason,
    });
    return { path, revision: revisionOf(content) };
  }

  review(turn: RepoAccess, requested?: string) {
    this.#repos.requireReadable(turn);
    if (requested === undefined) return this.#changes.summary(turn.roomId);
    const entry = this.#changes.entries(turn.roomId).get(keyOf(asRepoPath(requested)));
    if (!entry) throw new RequestError(404, 'Ese archivo no tiene cambios pendientes.');
    const textOf = (bytes: Uint8Array | null) => (bytes ? withUnixLines(decode(bytes)) : '');
    const signs = { same: ' ', gap: ' ', added: '+', removed: '-' };
    const diff = diffLines(textOf(entry.base), textOf(entry.content))
      .map(({ kind, text, unfinished }) => `${signs[kind]}${text}${unfinished ? ' ⟨sin salto de línea al final⟩' : ''}`)
      .join('\n');
    const shown = fitText(diff, MAX_RESPONSE_BYTES - ENVELOPE_BYTES);
    return {
      path: entry.path,
      diff: shown,
      ...(shown !== diff && { truncated: true, note: 'El diff no entró entero. Leé el archivo con repo_read.' }),
    };
  }

  async #open(turn: RepoAccess, requested: string, revision: string) {
    const root = this.#repos.requireEditable(turn);
    const { path, bytes, entry } = await this.#repos.open(turn, root, requested);
    if (revisionOf(bytes) !== revision) {
      throw refuse('el archivo cambió desde que lo leíste. Leelo de nuevo con repo_read.');
    }
    if (!entry && (await isLink(root, path))) throw refuse('es un enlace simbólico.');
    return { root, path, bytes, base: entry ? entry.base : bytes, seen: stateOf(entry) };
  }
}
