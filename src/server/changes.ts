import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { calledByApplying } from '../shared/recipients.ts';
import { MAX_COMMIT_CHARS, type ChangeKind, type PendingChange, type PendingChanges, type Room } from '../shared/types.ts';
import { isUnambiguous } from '../shared/unambiguous.ts';
import { oneLine } from './asks.ts';
import type { SavedMark } from './changes-mark.ts';
import { HUMAN_ID, SYSTEM_ID } from './db.ts';
import { refusal, type RequestError } from './errors.ts';
import { commitFiles, commitOutcome, headOf, requireCommittable, uncommitted, type CommitResult } from './git.ts';
import { cleanUp, hash, inspect, keyOf, missingFolders, publish, rollBack, type Publication, type Step } from './publish.ts';
import { record, sentences } from './recordText.ts';
import { requireNotBlind, requireOpen, type Rooms, type RepoAccess } from './rooms.ts';

const MAX_EDITS = 100;
const MAX_FILES = 200;
const MAX_PENDING_BYTES = 10_000_000;
const MAX_SUMMARY = 50;

// Otras herramientas ejecutan u obedecen estos archivos sin que nadie los abra.
const SENSITIVE =
  /(^|\/)(package\.json|\.gitattributes|\.gitmodules|\.mcp\.json|claude(\.local)?\.md|agents(\.override)?\.md|\.github|\.claude|\.codex|\.cursor|\.vscode|\.husky)(\/|$)|\.(bat|cmd|ps1|sh)$/i;

export interface Entry {
  path: string;
  base: Uint8Array | null;
  content: Uint8Array | null;
}

interface Row extends Entry {
  authors: string[];
  reason: string;
}

export interface Mark {
  ready: boolean;
  note: string;
  revision?: string | undefined;
}

interface Edit extends Entry {
  root: string;
  reason: string;
  seen: string | null;
}

function callEditor(room: Room): { called: string[]; note: string | false } {
  const { called, editor } = calledByApplying(room);
  return { called: called ? [called.id] : [], note: editor !== null && record().changes.editor[editor.state]({ name: editor.name }) };
}

function requireMessage(text: string): string {
  // Git limpia el mensaje así: si lo hiciera él, después no se podría reconocer el commit.
  const message = text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!message || message.length > MAX_COMMIT_CHARS || !message.split('\n').every(isUnambiguous)) {
    throw refusal(409, 'commit_message_invalid', { max: MAX_COMMIT_CHARS });
  }
  return message;
}

export const revisionOf = (bytes: Uint8Array) => hash(bytes).slice(0, 12);

const kindOf = ({ base, content }: Entry): ChangeKind =>
  base === null ? 'created' : content === null ? 'deleted' : 'modified';

export const stateOf = (entry: Entry | undefined) => (entry ? (entry.content ? hash(entry.content) : 'deleted') : null);

const sameBytes = (a: Uint8Array | null, b: Uint8Array | null) =>
  a === null || b === null ? a === b : Buffer.compare(a, b) === 0;

const toText = (bytes: Uint8Array | null) =>
  bytes === null ? '' : new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

const tokenOf = (rows: Row[]) =>
  hash(JSON.stringify(rows.map(({ path, base, content }) => [path, base && hash(base), content && hash(content)])));

const toStep = ({ path, base, content }: Entry): Step => ({
  path,
  before: base && hash(base),
  after: content && hash(content),
});

function resumeAt(cursor: string, version: number): number {
  const parts = /^(\d+):(\d+)$/.exec(cursor);
  if (!parts) throw refusal(400, 'repo_cursor_invalid');
  if (Number(parts[1]) !== version) throw refusal(409, 'changes_list_moved');
  return Number(parts[2]);
}

function conflictIn(root: string, step: Step): RequestError | null {
  const found = inspect(root, step);
  return found && refusal(409, found);
}

export class Changes {
  readonly #db: DatabaseSync;
  readonly #rooms: Rooms;

  constructor(db: DatabaseSync, rooms: Rooms) {
    this.#db = db;
    this.#rooms = rooms;
  }

  entries(roomId: string): Map<string, Entry> {
    return new Map(this.#rows(roomId).map(({ path, base, content }) => [keyOf(path), { path, base, content }]));
  }

  // La revision va con el final de la lista: quien la tiene recibió todos los archivos. El cursor lleva la versión, para que no cambien en el medio.
  summary(roomId: string, cursor?: string) {
    const names = this.#names(roomId);
    const rows = this.#rows(roomId);
    const { repoVersion, changesMark } = this.#rooms.find(roomId);
    const from = cursor === undefined ? 0 : resumeAt(cursor, repoVersion);
    const next = from + MAX_SUMMARY;
    const more = Math.max(0, rows.length - next);
    return {
      ...(more === 0 && { revision: String(repoVersion) }),
      ...(changesMark && { ready: changesMark.state === 'ready' }),
      files: rows.slice(from, next).map((row) => ({
        path: row.path,
        change: kindOf(row),
        by: row.authors.map((id) => names.get(id) ?? id),
        reason: row.reason,
      })),
      more,
      ...(more > 0 && { next_cursor: `${repoVersion}:${next}` }),
    };
  }

  token(roomId: string): string {
    return tokenOf(this.#rows(roomId));
  }

  view(roomId: string): PendingChanges {
    const { repo } = this.#rooms.find(roomId);
    const names = this.#names(roomId);
    const rows = this.#rows(roomId);
    const compared = this.#compare(repo, rows);
    const carried = compared?.carried ?? new Map<string, Uint8Array>();
    return {
      token: tokenOf(rows),
      head: compared?.head ?? null,
      files: rows.map((row): PendingChange => ({
        path: row.path,
        kind: kindOf(row),
        before: toText(row.base),
        after: toText(row.content),
        authors: row.authors.map((id) => names.get(id) ?? id),
        reason: row.reason,
        sensitive: SENSITIVE.test(row.path),
        conflict: (repo ? conflictIn(repo, toStep(row)) : refusal(409, 'conflict_no_repo'))?.problem ?? null,
        committed: carried.has(row.path) ? toText(carried.get(row.path)!) : null,
      })),
    };
  }

  // Todo lo que decide va después del último await: en el medio pudo cambiar el turno, el repo o el archivo.
  // Devuelve si los cambios estaban marcados como listos: con esta edición, dejan de estarlo.
  record(turn: RepoAccess, edit: Edit): { wasReady: boolean } {
    // Lanza si quien pidió perdió la credencial mientras se preparaba la edición: ese pedido no anota el tope.
    if (!turn.id) this.#rooms.noteRepoLimit(turn.roomId, turn.agentId, () => void turn.problem?.());
    let charge = () => {};
    let wasReady = false;
    this.#rooms.change(turn.roomId, (room) => {
      requireOpen(turn);
      if (turn.answered || turn.passed) throw refusal(409, 'edit_turn_over');
      if (room.repo !== edit.root || room.editor !== turn.agentId) throw refusal(409, 'edit_access_changed');
      if (this.#rooms.hasOutsideText(room.id)) throw refusal(409, 'turn_save_outside');
      if (turn.id && turn.repoEdits >= MAX_EDITS) throw refusal(409, 'edit_turn_full', { count: MAX_EDITS });
      const rows = this.#rows(turn.roomId);
      const previous = rows.find(({ path }) => keyOf(path) === keyOf(edit.path));
      if (stateOf(previous) !== edit.seen) throw refusal(409, 'edit_pending_changed');
      const base = previous ? previous.base : edit.base;
      const others = rows.filter((row) => row !== previous);
      const size = others.reduce((total, row) => total + (row.base?.length ?? 0) + (row.content?.length ?? 0), 0);
      if (others.length >= MAX_FILES || size + (base?.length ?? 0) + (edit.content?.length ?? 0) > MAX_PENDING_BYTES) {
        throw refusal(409, 'edit_too_many_pending');
      }
      if (!turn.id) charge = this.#rooms.prepareExternalCharge(turn.roomId, turn.agentId, 'repo_edit', 1);
      const kind = kindOf({ ...edit, base });
      if (sameBytes(base, edit.content)) this.#remove(turn.roomId, edit.path);
      else {
        const authors = [...new Set([...(previous?.authors ?? []), turn.agentId])];
        this.#db
          .prepare(
            `INSERT INTO repo_changes (room_id, path_key, path, base, content, authors, reason)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (room_id, path_key) DO UPDATE SET
               content = excluded.content, authors = excluded.authors, reason = excluded.reason`,
          )
          .run(turn.roomId, keyOf(edit.path), edit.path, base, edit.content, JSON.stringify(authors), edit.reason);
      }
      wasReady = room.changesMark?.state === 'ready';
      if (room.changesMark?.state === 'preparing') {
        this.#db.prepare(`UPDATE rooms SET changes_mark = json_set(changes_mark, '$.at', ?) WHERE id = ?`).run(new Date().toISOString(), room.id);
      }
      this.#touch(turn.roomId);
      return {
        type: 'repo_edit',
        author: turn.agentId,
        body: edit.reason,
        details: { turnId: turn.id, path: edit.path, change: kind },
      };
    }, () => {
      charge();
      turn.repoEdits++;
      if (turn.id) turn.repoChanged.add(edit.path);
    });
    return { wasReady };
  }

  mark(turn: RepoAccess, { ready, note: text, revision }: Mark): void {
    const note = oneLine(text);
    this.#rooms.change(turn.roomId, (room) => {
      requireOpen(turn);
      requireNotBlind(turn);
      if (turn.answered || turn.passed) throw refusal(409, 'edit_turn_over');
      if (room.editor !== turn.agentId) throw refusal(409, 'repo_not_editor');
      if (this.#rooms.hasOutsideText(room.id)) throw refusal(409, 'turn_save_outside');
      if (room.pendingChanges === 0) throw refusal(409, 'changes_none');
      if (ready && revision !== String(room.repoVersion)) throw refusal(409, 'ready_unseen');
      if (ready && room.changesMark?.state === 'ready' && room.changesMark.note === note) return null;
      const mark: SavedMark = { by: turn.agentId, ready, note, version: room.repoVersion, at: new Date().toISOString() };
      this.#db.prepare('UPDATE rooms SET changes_mark = ? WHERE id = ?').run(JSON.stringify(mark), room.id);
      const told = record().changes;
      return {
        type: 'repo_ready',
        author: turn.agentId,
        body: (ready ? told.ready : told.notReady)({ name: turn.agentName, note }),
        details: { turnId: turn.id },
      };
    });
  }

  propose(turn: RepoAccess, text: string): void {
    const message = requireMessage(text);
    this.#rooms.change(turn.roomId, (room) => {
      requireOpen(turn);
      requireNotBlind(turn);
      if (turn.answered || turn.passed) throw refusal(409, 'commit_request_turn_over');
      if (room.editor !== turn.agentId) throw refusal(409, 'commit_request_not_editor');
      if (this.#rooms.hasOutsideText(room.id)) throw refusal(409, 'turn_commit_request_outside');
      if (room.pendingChanges === 0) throw refusal(409, 'commit_request_no_changes');
      this.#db
        .prepare('UPDATE rooms SET commit_message = ?, commit_by = ?, commit_version = repo_version WHERE id = ?')
        .run(message, turn.agentId, room.id);
      return {
        type: 'commit_request',
        author: turn.agentId,
        notice: { code: 'commit_requested', name: turn.agentName, message },
        details: { turnId: turn.id },
      };
    });
  }

  apply(roomId: string, token: string): void {
    this.#publish(roomId, token, false);
  }

  // Lanza solo si no llegó a escribir nada: después de aplicar, lo que pase con el commit se avisa en el chat.
  commit(roomId: string, token: string, text: string, seenHead: string): void {
    const message = requireMessage(text);
    const rows = this.#requireSeen(roomId, token);
    this.#rooms.requireNoBlindRound(roomId);
    const root = this.#rooms.find(roomId).repo!;
    const head = requireCommittable(root, rows.map(({ path }) => path));
    if (head !== seenHead) throw refusal(409, 'commit_branch_changed');
    const id = randomBytes(4).toString('hex');
    this.#db
      .prepare('INSERT INTO repo_commits (id, room_id, repo, head, message) VALUES (?, ?, ?, ?, ?)')
      .run(id, roomId, root, head, message);
    try {
      this.#publish(roomId, token, true);
    } catch (error) {
      this.#db.prepare('DELETE FROM repo_commits WHERE id = ?').run(id);
      throw error;
    }
    let result: CommitResult;
    try {
      result = commitFiles(root, head, message, rows.map(({ path, content }) => ({ path, exists: content !== null })));
    } catch (error) {
      console.error('No se pudo commitear:', error);
      result = { state: 'unknown', output: (error as Error).message };
    }
    this.#tellCommit(id, roomId, message, result);
  }

  // Síncrono a propósito: así no se cruza con otra sala, una edición, un turno nuevo ni el cierre de la app.
  #publish(roomId: string, token: string, committing: boolean): void {
    const rows = this.#requireSeen(roomId, token);
    const root = this.#rooms.find(roomId).repo!;
    const steps = rows.map(toStep);
    const conflicts = steps.flatMap((step) => {
      const reason = conflictIn(root, step);
      return reason ? [refusal(409, 'conflict_in_file', { path: step.path, reason })] : [];
    });
    if (conflicts.length > 0) throw refusal(409, 'apply_conflicts', { count: conflicts.length, files: conflicts });

    const publication = { id: randomBytes(4).toString('hex'), root, steps, newFolders: missingFolders(root, steps) };
    this.#db
      .prepare(`INSERT INTO repo_publications (id, room_id, state, plan) VALUES (?, ?, 'applying', ?)`)
      .run(publication.id, roomId, JSON.stringify(publication));
    try {
      publish(publication, new Map(rows.flatMap(({ path, content }) => (content ? [[path, content]] : []))));
      this.#rooms.change(roomId, (room) => {
        this.#db.prepare('DELETE FROM repo_changes WHERE room_id = ?').run(roomId);
        this.#db.prepare(`UPDATE repo_publications SET state = 'applied' WHERE id = ?`).run(publication.id);
        this.#touch(roomId);
        const { applied, appliedUncommitted } = record().changes;
        const count = steps.length;
        const files = steps.map(({ path }) => path);
        if (committing) return { type: 'repo_apply', author: HUMAN_ID, body: applied({ count }), details: { files } };
        const { called, note } = callEditor(room);
        return {
          type: 'repo_apply',
          author: HUMAN_ID,
          body: sentences(appliedUncommitted({ count }), note),
          details: { files, called },
        };
      });
    } catch (error) {
      if (this.#stateOf(publication.id) === 'applying') {
        console.error('No se pudieron aplicar los cambios:', error);
        const undone = this.#finish(roomId, publication, 'applying');
        throw refusal(409, undone ? 'apply_undone' : 'apply_not_undone');
      }
      console.error(error);
    }
    this.#finish(roomId, publication, 'applied');
  }

  discard(roomId: string, token: string, path?: string): void {
    const rows = this.#requireSeen(roomId, token);
    const chosen = path === undefined ? rows : rows.filter((row) => row.path === path);
    if (chosen.length === 0) throw refusal(404, 'change_not_pending');
    this.#rooms.change(roomId, () => {
      for (const row of chosen) this.#remove(roomId, row.path);
      this.#touch(roomId);
      return {
        type: 'repo_discard',
        author: HUMAN_ID,
        body: path === undefined ? record().changes.discarded : record().changes.discardedFile({ path }),
      };
    });
  }

  recover(): void {
    const pending = this.#db.prepare('SELECT room_id AS roomId, state, plan FROM repo_publications').all() as {
      roomId: string;
      state: 'applying' | 'applied';
      plan: string;
    }[];
    for (const { roomId, state, plan } of pending) {
      const finished = this.#finish(roomId, JSON.parse(plan), state);
      if (finished && state === 'applying') this.#rooms.addNotice(roomId, record().changes.lost);
    }
    this.#recoverCommits();
  }

  #recoverCommits(): void {
    const lost = this.#db.prepare('SELECT id, room_id AS roomId, repo, head, message FROM repo_commits').all() as {
      id: string;
      roomId: string;
      repo: string;
      head: string;
      message: string;
    }[];
    for (const { id, roomId, repo, head, message } of lost) {
      let result: CommitResult;
      try {
        const outcome = commitOutcome(repo, head, message);
        result = outcome.state === 'done' ? outcome : { state: outcome.state === 'none' ? 'failed' : 'unknown', output: '' };
      } catch (error) {
        console.error('No se pudo revisar un commit interrumpido:', error);
        result = { state: 'unknown', output: '' };
      }
      this.#tellCommit(id, roomId, message, result, true);
    }
  }

  // La anotación se borra junto con el aviso: si la app se cae antes, al reabrir se revisa de nuevo.
  #tellCommit(id: string, roomId: string, message: string, result: CommitResult, recovered = false): void {
    const told = record().commit;
    const kept = told.message({ message });
    const said = result.state !== 'done' && result.output && told.git({ output: JSON.stringify(result.output) });
    this.#rooms.change(roomId, (room) => {
      this.#db.prepare('DELETE FROM repo_commits WHERE id = ?').run(id);
      const { called, note } = recovered ? { called: [], note: false as const } : callEditor(room);
      if (result.state === 'done') {
        return {
          type: 'repo_commit',
          author: HUMAN_ID,
          body: sentences(told.done({ commit: result.oid.slice(0, 7), title: message.split('\n')[0]! }), note),
          details: { called },
        };
      }
      return {
        type: 'notice',
        author: SYSTEM_ID,
        body:
          result.state === 'failed'
            ? sentences(told.failed, recovered ? told.lost : told.left, kept, said, note)
            : sentences(told.unconfirmed, kept, said, note),
        details: { called },
      };
    });
  }

  // Sin Git a mano, la revisión igual se muestra para aplicar. Sin head no se puede commitear.
  #compare(repo: string | null, rows: Row[]): { head: string; carried: Map<string, Uint8Array> } | null {
    if (!repo || rows.length === 0) return null;
    try {
      const head = headOf(repo);
      if (!head) return null;
      const carried = uncommitted(repo, rows.map(({ path }) => path));
      // Borrar un archivo que Git no seguía no entra en ningún commit.
      for (const { path, content } of rows) if (content === null && carried.get(path)?.length === 0) carried.delete(path);
      return { head, carried };
    } catch (error) {
      console.error('No se pudo comparar con el último commit:', error);
      return null;
    }
  }

  #finish(roomId: string, publication: Publication, state: 'applying' | 'applied'): boolean {
    let kept: string[];
    try {
      kept = state === 'applied' ? cleanUp(publication) : rollBack(publication);
    } catch (error) {
      console.error('No se pudo terminar de ordenar el repo:', error);
      this.#rooms.addNotice(roomId, record().changes.untidy({ folder: publication.root, ending: `.salas-${publication.id}.old` }));
      return false;
    }
    this.#db.prepare('DELETE FROM repo_publications WHERE id = ?').run(publication.id);
    if (kept.length > 0) this.#rooms.addNotice(roomId, record().changes.keptBoth({ files: kept.join(', ') }));
    return true;
  }

  #requireSeen(roomId: string, token: string): Row[] {
    if (this.#rooms.find(roomId).turn) throw refusal(409, 'changes_turn_running');
    const rows = this.#rows(roomId);
    if (rows.length === 0) throw refusal(409, 'changes_none');
    if (tokenOf(rows) !== token) throw refusal(409, 'changes_stale');
    return rows;
  }

  #rows(roomId: string): Row[] {
    const rows = this.#db
      .prepare('SELECT path, base, content, authors, reason FROM repo_changes WHERE room_id = ? ORDER BY path_key')
      .all(roomId) as unknown as (Omit<Row, 'authors'> & { authors: string })[];
    return rows.map((row) => ({ ...row, authors: JSON.parse(row.authors) }));
  }

  #names(roomId: string): Map<string, string> {
    return new Map(this.#rooms.everyone(roomId).map(({ id, name }) => [id, name]));
  }

  #remove(roomId: string, path: string): void {
    this.#db.prepare('DELETE FROM repo_changes WHERE room_id = ? AND path_key = ?').run(roomId, keyOf(path));
  }

  #touch(roomId: string): void {
    this.#db
      .prepare(
        `UPDATE rooms SET repo_version = repo_version + 1,
           changes_mark = CASE WHEN EXISTS (SELECT 1 FROM repo_changes WHERE room_id = rooms.id) THEN changes_mark END
         WHERE id = ?`,
      )
      .run(roomId);
  }

  #stateOf(id: string): string | undefined {
    return this.#db.prepare('SELECT state FROM repo_publications WHERE id = ?').get(id)?.state as string | undefined;
  }
}
