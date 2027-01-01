import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { diffLines } from '../shared/diff.ts';
import { isUnambiguous } from '../shared/unambiguous.ts';
import { forAgents } from './agentText.ts';
import { revisionOf, stateOf, type Changes, type Mark } from './changes.ts';
import { refusal } from './errors.ts';
import { isIgnored, isLink } from './git.ts';
import { composed, keyOf, LEFTOVER, resolveFolder } from './publish.ts';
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

const withUnixLines = (text: string) => text.replaceAll('\r\n', '\n');

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw refusal(409, 'edit_not_utf8');
  }
}

function encode(text: string): Uint8Array {
  if (text.includes('\0') || !text.isWellFormed()) throw refusal(409, 'edit_text_invalid');
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MAX_FILE_BYTES) throw refusal(409, 'edit_too_large');
  return bytes;
}

function replaceOnce(original: string, oldText: string, newText: string): string {
  const usesCrlf = original.includes('\r\n');
  if (usesCrlf && /(^|[^\r])\n/.test(original)) throw refusal(409, 'edit_mixed_line_endings');
  const text = withUnixLines(original);
  const wanted = withUnixLines(oldText);
  const at = text.indexOf(wanted);
  if (at === -1) throw refusal(409, 'edit_old_text_missing');
  if (text.indexOf(wanted, at + 1) !== -1) throw refusal(409, 'edit_old_text_repeated');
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
    if (Buffer.compare(content, found.bytes) === 0) throw refusal(409, 'edit_unchanged');
    return { path: found.path, revision: revisionOf(content), ...this.#save(turn, { ...found, content, reason: change.reason }) };
  }

  mark(turn: RepoAccess, mark: Mark): void {
    this.#repos.requireEditable(turn);
    this.#changes.mark(turn, mark);
  }

  propose(turn: RepoAccess, message: string): void {
    this.#repos.requireEditable(turn);
    this.#changes.propose(turn, message);
  }

  async remove(turn: RepoAccess, change: Change & { revision: string }) {
    const found = await this.#open(turn, change.path, change.revision);
    decode(found.bytes);
    return { path: found.path, deleted: true, ...this.#save(turn, { ...found, content: null, reason: change.reason }) };
  }

  async create(turn: RepoAccess, change: Change & { content: string }) {
    const root = this.#repos.requireEditable(turn);
    const requested = composed(change.path.replaceAll('\\', '/').replace(/^(\.\/)+/, ''));
    const segments = requested.split('/');
    if (segments.some((name) => INVALID_SEGMENT.test(name) || !isUnambiguous(name) || RESERVED.test(name))) throw refusal(409, 'edit_path_invalid');
    if (isExcluded(requested)) throw refusal(409, 'edit_path_excluded');
    if (join(root, requested).length > MAX_PATH_CHARS) throw refusal(409, 'edit_path_too_long');

    const folder = resolveFolder(root, dirname(requested));
    if (!folder) throw refusal(409, 'edit_folder_invalid');
    const path = [folder.existing, ...folder.missing, segments.at(-1)!].filter(Boolean).join('/');
    const key = keyOf(path);
    const entries = this.#changes.entries(turn.roomId);
    const own = entries.get(key);
    const taken = own ? own.content !== null : lstatSync(join(root, path), { throwIfNoEntry: false }) !== undefined;
    if (taken) throw refusal(409, 'edit_file_exists');
    for (const [other, { content }] of entries) {
      if (content !== null && (other.startsWith(`${key}/`) || key.startsWith(`${other}/`))) throw refusal(409, 'edit_path_clash');
    }
    if (await isIgnored(root, path)) throw refusal(409, 'edit_git_ignored');

    const content = encode(withUnixLines(change.content));
    const saved = this.#save(turn, {
      root,
      path: own?.path ?? path,
      base: null,
      seen: stateOf(own),
      content,
      reason: change.reason,
    });
    return { path, revision: revisionOf(content), ...saved };
  }

  review(turn: RepoAccess, { path, cursor }: { path?: string | undefined; cursor?: string | undefined }) {
    this.#repos.requireReadable(turn);
    if (path === undefined) return this.#changes.summary(turn.roomId, cursor);
    const entry = this.#changes.entries(turn.roomId).get(keyOf(asRepoPath(path)));
    if (!entry) throw refusal(404, 'change_not_pending');
    const textOf = (bytes: Uint8Array | null) => (bytes ? withUnixLines(decode(bytes)) : '');
    const signs = { same: ' ', gap: ' ', added: '+', removed: '-' };
    const { unfinishedLine, diffCut } = forAgents().replies;
    const diff = diffLines(textOf(entry.base), textOf(entry.content))
      .map(({ kind, text, unfinished }) => {
        const line = `${signs[kind]}${text}`;
        return unfinished ? unfinishedLine({ line }) : line;
      })
      .join('\n');
    const shown = fitText(diff, MAX_RESPONSE_BYTES - ENVELOPE_BYTES);
    return {
      path: entry.path,
      diff: shown,
      ...(shown !== diff && { truncated: true, note: diffCut }),
    };
  }

  #save(turn: RepoAccess, change: Parameters<Changes['record']>[1]): { next?: string } {
    const { wasReady } = this.#changes.record(turn, change);
    return wasReady ? { next: forAgents().replies.noLongerReady } : {};
  }

  async #open(turn: RepoAccess, requested: string, revision: string) {
    const root = this.#repos.requireEditable(turn);
    const { path, bytes, entry } = await this.#repos.open(turn, root, requested);
    if (revisionOf(bytes) !== revision) throw refusal(409, 'edit_file_changed');
    if (!entry && (await isLink(root, path))) throw refusal(409, 'edit_is_link');
    return { root, path, bytes, base: entry ? entry.base : bytes, seen: stateOf(entry) };
  }
}
