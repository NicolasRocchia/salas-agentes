import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { calledByApplying } from '../shared/recipients.ts';
import { MAX_COMMIT_CHARS, type ChangeKind, type PendingChange, type PendingChanges, type Room } from '../shared/types.ts';
import { isUnambiguous } from '../shared/unambiguous.ts';
import { HUMAN_ID, SYSTEM_ID } from './db.ts';
import { RequestError } from './errors.ts';
import { commitFiles, commitOutcome, headOf, requireCommittable, uncommitted, type CommitResult } from './git.ts';
import { cleanUp, hash, inspect, missingFolders, publish, rollBack, type Publication, type Step } from './publish.ts';
import { requireNotBlind, requireOpen, type Rooms, type RepoAccess } from './rooms.ts';

const MAX_EDITS = 100;
const MAX_FILES = 200;
const MAX_PENDING_BYTES = 10_000_000;
const MAX_SUMMARY = 50;

// Otras herramientas ejecutan u obedecen estos archivos sin que nadie los abra.
const SENSITIVE =
  /(^|\/)(package\.json|\.gitattributes|\.gitmodules|\.mcp\.json|claude(\.local)?\.md|agents(\.override)?\.md|\.github|\.claude|\.codex|\.cursor|\.vscode|\.husky)(\/|$)|\.(bat|cmd|ps1|sh)$/i;

const CLOSED = 'Se aplican o descartan sin ningún turno en curso: esperá a que termine, o cortalo.';

export interface Entry {
  path: string;
  base: Uint8Array | null;
  content: Uint8Array | null;
}

interface Row extends Entry {
  authors: string[];
  reason: string;
}

interface Edit extends Entry {
  root: string;
  reason: string;
  seen: string | null;
}

function callEditor(room: Room): { called: string[]; note: string } {
  const { called, note } = calledByApplying(room);
  return { called: called ? [called.id] : [], note: note && ` ${note}` };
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
    throw new RequestError(409, `El mensaje del commit va sin caracteres invisibles ni espacios especiales, y con hasta ${MAX_COMMIT_CHARS} caracteres.`);
  }
  return message;
}

export const keyOf = (path: string) => path.toLowerCase();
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

  summary(roomId: string) {
    const names = this.#names(roomId);
    const rows = this.#rows(roomId);
    return {
      files: rows.slice(0, MAX_SUMMARY).map((row) => ({
        path: row.path,
        change: kindOf(row),
        by: row.authors.map((id) => names.get(id) ?? id),
        reason: row.reason,
      })),
      more: Math.max(0, rows.length - MAX_SUMMARY),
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
        conflict: repo ? inspect(repo, toStep(row)) : 'la sala no tiene un repo',
        committed: carried.has(row.path) ? toText(carried.get(row.path)!) : null,
      })),
    };
  }

  // Todo lo que decide va después del último await: en el medio pudo cambiar el turno, el repo o el archivo.
  record(turn: RepoAccess, edit: Edit): void {
    // Lanza si quien pidió perdió la credencial mientras se preparaba la edición: ese pedido no anota el tope.
    if (!turn.id) this.#rooms.noteRepoLimit(turn.roomId, turn.agentId, () => void turn.problem?.());
    let charge = () => {};
    this.#rooms.change(turn.roomId, (room) => {
      requireOpen(turn);
      if (turn.answered || turn.passed) {
        throw new RequestError(409, 'Ya terminaste este turno: no se guardó. Terminá sin agregar nada.');
      }
      if (room.repo !== edit.root || room.editor !== turn.agentId) {
        throw new RequestError(409, 'La persona cambió el acceso al repo: no se guardó.');
      }
      const outside = this.#rooms.outsideTextReason(room.id);
      if (outside) throw new RequestError(409, `${outside}: no se guardó.`);
      if (turn.id && turn.repoEdits >= MAX_EDITS) {
        throw new RequestError(409, `Llegaste a ${MAX_EDITS} ediciones en ${turn.id ? 'este turno' : 'esta ronda'}. Respondé con send.`);
      }
      const rows = this.#rows(turn.roomId);
      const previous = rows.find(({ path }) => keyOf(path) === keyOf(edit.path));
      if (stateOf(previous) !== edit.seen) {
        throw new RequestError(409, 'No se guardó: el archivo cambió. Leelo de nuevo con repo_read.');
      }
      const base = previous ? previous.base : edit.base;
      const others = rows.filter((row) => row !== previous);
      const size = others.reduce((total, row) => total + (row.base?.length ?? 0) + (row.content?.length ?? 0), 0);
      if (others.length >= MAX_FILES || size + (base?.length ?? 0) + (edit.content?.length ?? 0) > MAX_PENDING_BYTES) {
        throw new RequestError(409, 'No se guardó: hay demasiados cambios pendientes. Pedile a la persona que los aplique.');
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
  }

  propose(turn: RepoAccess, text: string): void {
    const message = requireMessage(text);
    this.#rooms.change(turn.roomId, (room) => {
      requireOpen(turn);
      requireNotBlind(turn);
      if (turn.answered || turn.passed) throw new RequestError(409, 'Ya terminaste este turno: no se propuso.');
      if (room.editor !== turn.agentId) throw new RequestError(409, 'Solo quien edita el repo puede proponer un commit.');
      const outside = this.#rooms.outsideTextReason(room.id);
      if (outside) throw new RequestError(409, `${outside}: no se propuso.`);
      if (room.pendingChanges === 0) throw new RequestError(409, 'No hay cambios pendientes para commitear.');
      this.#db
        .prepare('UPDATE rooms SET commit_message = ?, commit_by = ?, commit_version = repo_version WHERE id = ?')
        .run(message, turn.agentId, room.id);
      return {
        type: 'commit_request',
        author: turn.agentId,
        body: `${turn.agentName} propuso commitear los cambios con este mensaje:\n\n${message}`,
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
    if (head !== seenHead) {
      throw new RequestError(409, 'No se aplicó ni se commiteó nada: la rama cambió desde que revisaste. Revisá los cambios de nuevo.');
    }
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
      const problem = inspect(root, step);
      return problem ? [`${step.path}: ${problem}`] : [];
    });
    if (conflicts.length > 0) {
      throw new RequestError(409, `No se aplicó nada. Hay archivos con conflictos: ${conflicts.join('; ')}.`);
    }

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
        const count = steps.length === 1 ? '1 archivo' : `${steps.length} archivos`;
        const body = `Se aplicaron los cambios de ${count} en la carpeta del repo`;
        const files = steps.map(({ path }) => path);
        if (committing) return { type: 'repo_apply', author: HUMAN_ID, body: `${body}.`, details: { files } };
        const { called, note } = callEditor(room);
        return {
          type: 'repo_apply',
          author: HUMAN_ID,
          body: `${body}, sin commitear.${note}`,
          details: { files, called },
        };
      });
    } catch (error) {
      if (this.#stateOf(publication.id) === 'applying') {
        console.error('No se pudieron aplicar los cambios:', error);
        const undone = this.#finish(roomId, publication, 'applying');
        throw new RequestError(
          409,
          undone
            ? 'No se pudieron aplicar los cambios, así que los deshice. Si tenés alguno de esos archivos abierto en otro programa, cerralo y probá de nuevo.'
            : 'No se pudieron aplicar los cambios ni deshacerlos del todo. Mirá el aviso en el chat.',
        );
      }
      console.error(error);
    }
    this.#finish(roomId, publication, 'applied');
  }

  discard(roomId: string, token: string, path?: string): void {
    const rows = this.#requireSeen(roomId, token);
    const chosen = path === undefined ? rows : rows.filter((row) => row.path === path);
    if (chosen.length === 0) throw new RequestError(404, 'Ese archivo no tiene cambios pendientes.');
    this.#rooms.change(roomId, () => {
      for (const row of chosen) this.#remove(roomId, row.path);
      this.#touch(roomId);
      return {
        type: 'repo_discard',
        author: HUMAN_ID,
        body: path === undefined ? 'Se descartaron los cambios del repo.' : `Se descartaron los cambios de ${path}.`,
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
      if (finished && state === 'applying') {
        this.#rooms.addNotice(
          roomId,
          'La app se cerró mientras aplicaba cambios del repo. Los deshizo y siguen pendientes en la pestaña Cambios.',
        );
      }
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
    const where = recovered
      ? 'La app se cerró mientras commiteaba y el commit no está en la rama actual: revisá tu carpeta y la pestaña Cambios.'
      : 'Los cambios quedaron aplicados en tu carpeta, sin commitear.';
    const kept = ` El mensaje era: “${message}”.`;
    const said = result.state !== 'done' && result.output ? ` Esto dijo Git (datos): ${JSON.stringify(result.output)}` : '';
    this.#rooms.change(roomId, (room) => {
      this.#db.prepare('DELETE FROM repo_commits WHERE id = ?').run(id);
      const { called, note } = recovered ? { called: [], note: '' } : callEditor(room);
      if (result.state === 'done') {
        return {
          type: 'repo_commit',
          author: HUMAN_ID,
          body: `Se commiteó ${result.oid.slice(0, 7)}: “${message.split('\n')[0]}”.${note}`,
          details: { called },
        };
      }
      return {
        type: 'notice',
        author: SYSTEM_ID,
        body:
          result.state === 'failed'
            ? `No se commiteó. ${where}${kept}${said}${note}`
            : `No pude confirmar si el commit se hizo. Miralo con git log antes de commitear de nuevo.${kept}${said}${note}`,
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
      this.#rooms.addNotice(
        roomId,
        `No pude terminar de ordenar ${publication.root}. Puede haber archivos terminados en .salas-${publication.id}.old con la versión anterior: no los borres. Se reintenta al reabrir la app.`,
      );
      return false;
    }
    this.#db.prepare('DELETE FROM repo_publications WHERE id = ?').run(publication.id);
    if (kept.length > 0) {
      this.#rooms.addNotice(
        roomId,
        `Otro programa cambió archivos mientras se aplicaban los cambios. Conservé las dos versiones; la apartada está en: ${kept.join(', ')}.`,
      );
    }
    return true;
  }

  #requireSeen(roomId: string, token: string): Row[] {
    if (this.#rooms.find(roomId).turn) throw new RequestError(409, CLOSED);
    const rows = this.#rows(roomId);
    if (rows.length === 0) throw new RequestError(409, 'No hay cambios pendientes.');
    if (tokenOf(rows) !== token) throw new RequestError(409, 'Los cambios ya no son los que estabas viendo. Revisalos de nuevo.');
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
    this.#db.prepare('UPDATE rooms SET repo_version = repo_version + 1 WHERE id = ?').run(roomId);
  }

  #stateOf(id: string): string | undefined {
    return this.#db.prepare('SELECT state FROM repo_publications WHERE id = ?').get(id)?.state as string | undefined;
  }
}
