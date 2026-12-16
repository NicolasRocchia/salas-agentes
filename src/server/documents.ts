import { createHash } from 'node:crypto';
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { DocumentFile, DocumentView, DocumentVersion } from '../shared/types.ts';
import { HUMAN_ID } from './db.ts';
import { RequestError } from './errors.ts';
import { ENVELOPE_BYTES, fitText, MAX_RESPONSE_BYTES, sizeOf } from './response.ts';
import { requireNotBlind, requireOpen, type Rooms, type Turn } from './rooms.ts';
import {
  bodyOf,
  normalizeText,
  parseSections,
  replaceSection,
  sameText,
  sectionKey,
  validateDocument,
  type Section,
} from './sections.ts';

const FILE_NAME = 'documento.md';
const RETRY_MS = 5_000;
const MAX_FILE_BYTES = 2_000_000;
const VERSIONS_PER_PAGE = 30;
const MAX_LISTED_SECTIONS = 100;
export const MAX_EDITS = 10;
const MAX_SECTION_BYTES = MAX_RESPONSE_BYTES - ENVELOPE_BYTES;

interface SectionMark {
  title: string | null;
  author: string;
  version: number;
  changedAt: string;
}

interface Snapshot {
  version: number;
  content: string;
  marks: SectionMark[];
}

interface Change {
  roomId: string;
  author: string;
  reason: string;
  details?: Record<string, unknown>;
}

interface Patch {
  roomId: string;
  section: string;
  content: string;
  revision?: string | undefined;
  reason: string;
}

type FileReading =
  | { kind: 'missing' }
  | { kind: 'unreadable' }
  | { kind: 'read'; fingerprint: string; content: string | null; problem: string | null };

const EMPTY: Snapshot = { version: 0, content: '', marks: [] };

const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

// Solo se obtiene leyendo la sección: así un agente no puede reemplazar un texto que no vio.
const revisionOf = (roomId: string, { title, version }: SectionMark) =>
  hash(`${roomId}:${sectionKey(title)}:${version}`).slice(0, 12);

const findSection = <T extends { title: string | null }>(sections: T[], title: string) =>
  sections.find((section) => section.title !== null && sectionKey(section.title) === sectionKey(title.replace(/^\s*##\s+/, '')));

function markSections(before: Snapshot, sections: Section[], change: Omit<SectionMark, 'title'>): SectionMark[] {
  const previous = new Map(parseSections(before.content).sections.map(({ title, text }) => [title, text]));
  const marks = new Map(before.marks.map((mark) => [mark.title, mark]));
  return sections.map(({ title, text }) => {
    const unchanged = previous.has(title) && sameText(previous.get(title)!, text);
    return unchanged ? marks.get(title)! : { title, ...change };
  });
}

export class Documents {
  readonly #db: DatabaseSync;
  readonly #rooms: Rooms;
  readonly #pending = new Set<string>();
  #retry: NodeJS.Timeout | undefined;

  constructor(db: DatabaseSync, rooms: Rooms) {
    this.#db = db;
    this.#rooms = rooms;
  }

  start(): void {
    const rows = this.#db.prepare('SELECT DISTINCT room_id AS id FROM doc_versions').all();
    for (const { id } of rows) this.#export(id as string);
  }

  close(): void {
    clearTimeout(this.#retry);
    for (const roomId of [...this.#pending]) this.#export(roomId);
    clearTimeout(this.#retry);
  }

  view(roomId: string): DocumentView {
    const { version, content, marks } = this.#current(roomId);
    const people = new Map(this.#rooms.find(roomId).participants.map((participant) => [participant.id, participant]));
    return {
      version,
      content,
      last: version > 0 ? this.#versions(roomId, version + 1, 1)[0]! : null,
      previousContent: version > 0 ? this.#snapshot(roomId, version - 1).content : '',
      sections: marks.map(({ title, author, version, changedAt }) => ({
        title,
        authorName: people.get(author)?.name ?? author,
        authorColor: people.get(author)?.color ?? null,
        version,
        changedAt,
      })),
      path: this.#path(roomId),
      file: this.#describeFile(roomId),
    };
  }

  history(roomId: string, before = Number.MAX_SAFE_INTEGER): { versions: DocumentVersion[]; hasMore: boolean } {
    const versions = this.#versions(roomId, before, VERSIONS_PER_PAGE + 1);
    return { versions: versions.slice(0, VERSIONS_PER_PAGE), hasMore: versions.length > VERSIONS_PER_PAGE };
  }

  comparison(roomId: string, version: number): { content: string; previousContent: string } {
    const { content } = this.#snapshot(roomId, version);
    return { content, previousContent: version > 0 ? this.#snapshot(roomId, version - 1).content : '' };
  }

  summary(roomId: string): { sections: string[]; more: number } {
    const titles = this.#current(roomId).marks.flatMap(({ title }) => title ?? []);
    return {
      sections: titles.slice(0, MAX_LISTED_SECTIONS),
      more: Math.max(0, titles.length - MAX_LISTED_SECTIONS),
    };
  }

  read(roomId: string, title?: string) {
    const { version, content, marks } = this.#current(roomId);
    const { sections } = parseSections(content);
    const describe = (mark: SectionMark, section: Section) => {
      const body = bodyOf(section);
      const editable = mark.title !== null && sizeOf(body) <= MAX_SECTION_BYTES;
      // Sin revision no se puede editar: evita reemplazar una sección que no se mostró entera.
      return { title: mark.title, chars: body.length, ...(editable && { revision: revisionOf(roomId, mark) }) };
    };
    if (title !== undefined) {
      const section = findSection(sections, title);
      const mark = findSection(marks, title);
      if (!section || !mark) {
        throw new RequestError(404, `No existe esa sección. Hay: ${JSON.stringify(this.summary(roomId).sections)}.`);
      }
      const body = bodyOf(section);
      const shown = fitText(body, MAX_SECTION_BYTES);
      return {
        version,
        ...describe(mark, section),
        content: shown,
        ...(shown !== body && { truncated: true }),
      };
    }
    const described = marks.map((mark, index) => describe(mark, sections[index]!));
    const whole = { version, sections: described, content };
    if (sizeOf(whole) <= MAX_RESPONSE_BYTES) return whole;
    const listed = described.slice(0, MAX_LISTED_SECTIONS).map(({ title, chars }) => ({ title, chars }));
    return { version, sections: listed, note: 'El documento es largo: leé cada sección con section.' };
  }

  patchInTurn(turn: Turn, patch: Omit<Patch, 'roomId'>) {
    const authorize = () => {
      requireOpen(turn);
      requireNotBlind(turn);
      if (turn.answered) throw new RequestError(409, 'Ya respondiste en este turno: no se guardó. Terminá sin agregar nada.');
      if (turn.passed) throw new RequestError(409, 'Ya pasaste en este turno: no se guardó. Terminá sin agregar nada.');
      if (turn.edits >= MAX_EDITS) {
        throw new RequestError(409, `Llegaste a ${MAX_EDITS} ediciones en este turno. Respondé con send.`);
      }
    };
    const result = this.#patch({ ...patch, roomId: turn.roomId }, turn.agentId, authorize, { turnId: turn.id });
    if (result.saved) turn.edits++;
    return result;
  }

  patchAsExternal(agentId: string, patch: Patch) {
    return this.#patch(patch, agentId, () => {
      const blocked = this.#rooms.blockedReason(this.#rooms.find(patch.roomId), agentId);
      if (blocked) throw new RequestError(409, `${blocked}: no se guardó. Podés seguir leyendo.`);
      if (this.#rooms.editsInRound(patch.roomId, agentId) >= MAX_EDITS) {
        throw new RequestError(409, `Llegaste a ${MAX_EDITS} ediciones en esta ronda. Esperá a que escriba la persona.`);
      }
    });
  }

  save(roomId: string, content: string, baseVersion: number): void {
    const change = { roomId, author: HUMAN_ID, reason: 'Edición desde la app' };
    this.#commit(change, (current) => {
      this.#requireCurrent(current, baseVersion);
      return normalizeText(content);
    });
  }

  restore(roomId: string, version: number, baseVersion: number): void {
    const change = { roomId, author: HUMAN_ID, reason: `Vuelta a la versión ${version}` };
    this.#commit(change, (current) => {
      this.#requireCurrent(current, baseVersion);
      return this.#snapshot(roomId, version).content;
    });
  }

  importFile(roomId: string, baseVersion: number, fingerprint: string): void {
    const reading = this.#requireSameFile(roomId, fingerprint);
    if (reading.content === null) throw new RequestError(400, reading.problem!);
    const content = reading.content;
    const change = { roomId, author: HUMAN_ID, reason: 'Cambios hechos en el archivo' };
    this.#commit(change, (current) => {
      this.#requireCurrent(current, baseVersion);
      return content;
    });
  }

  discardFile(roomId: string, fingerprint: string): void {
    this.#requireSameFile(roomId, fingerprint);
    this.#rememberFile(roomId, 0, fingerprint);
    this.#export(roomId);
  }

  #patch(patch: Patch, author: string, authorize: () => void, details?: Record<string, unknown>) {
    const { roomId, section, content, revision, reason } = patch;
    const { snapshot, saved } = this.#commit({ roomId, author, reason, ...(details && { details }) }, (current) => {
      authorize();
      if (sizeOf(content) > MAX_SECTION_BYTES) {
        throw new RequestError(400, 'No se guardó: la sección es tan larga que después no se podría leer entera. Dividila en varias.');
      }
      const updated = replaceSection(current.content, section, content);
      if (updated === current.content) return updated;
      const mark = findSection(current.marks, section);
      if (mark && revision !== revisionOf(roomId, mark)) {
        throw new RequestError(
          409,
          'No se guardó: la sección ya existe y cambió, o no la leíste. Leela con doc_read y rehacé tu cambio sobre ese texto.',
        );
      }
      if (!mark && revision !== undefined) {
        throw new RequestError(409, 'No se guardó: esa sección ya no existe. Leé el documento con doc_read antes de seguir.');
      }
      return updated;
    });
    return { version: snapshot.version, revision: revisionOf(roomId, findSection(snapshot.marks, section)!), saved };
  }

  #commit(change: Change, compose: (current: Snapshot) => string): { snapshot: Snapshot; saved: boolean } {
    const { roomId, author, reason, details } = change;
    const event = this.#rooms.change(roomId, () => {
      const before = this.#current(roomId);
      const content = compose(before);
      if (content === before.content) return null;

      const sections = validateDocument(content);
      const version = before.version + 1;
      const changedAt = new Date().toISOString();
      const marks = markSections(before, sections, { author, version, changedAt });
      const changed = marks.filter((mark) => mark.version === version);
      const removed = before.marks.some(({ title }) => !marks.some((mark) => mark.title === title));
      const section = changed.length === 1 && !removed ? changed[0]!.title : null;
      this.#db
        .prepare(
          `INSERT INTO doc_versions (room_id, version, content, marks, section, author, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(roomId, version, content, JSON.stringify(marks), section, author, reason, changedAt);
      return { type: 'doc_patch', author, body: reason, details: { ...details, version, section } };
    });
    this.#export(roomId);
    return { snapshot: this.#current(roomId), saved: event !== null };
  }

  #requireCurrent({ version }: Snapshot, baseVersion: number): void {
    if (version !== baseVersion) {
      throw new RequestError(409, `El documento cambió: ahora es la versión ${version}. No se guardó nada.`);
    }
  }

  #current(roomId: string): Snapshot {
    const row = this.#db
      .prepare('SELECT version, content, marks FROM doc_versions WHERE room_id = ? ORDER BY version DESC LIMIT 1')
      .get(roomId);
    return row ? { ...(row as unknown as Snapshot), marks: JSON.parse(row.marks as string) } : EMPTY;
  }

  #snapshot(roomId: string, version: number): Snapshot {
    if (version === 0) return EMPTY;
    const row = this.#db
      .prepare('SELECT version, content, marks FROM doc_versions WHERE room_id = ? AND version = ?')
      .get(roomId, version);
    if (!row) throw new RequestError(404, 'Esa versión no existe.');
    return { ...(row as unknown as Snapshot), marks: JSON.parse(row.marks as string) };
  }

  #versions(roomId: string, before: number, limit: number): DocumentVersion[] {
    return this.#db
      .prepare(
        `SELECT d.version, d.section, d.reason, a.name AS authorName, a.color AS authorColor, d.created_at AS createdAt
         FROM doc_versions d JOIN agents a ON a.id = d.author
         WHERE d.room_id = ? AND d.version < ? ORDER BY d.version DESC LIMIT ?`,
      )
      .all(roomId, before, limit) as unknown as DocumentVersion[];
  }

  #path(roomId: string): string {
    return join(this.#rooms.workdir(roomId), FILE_NAME);
  }

  #readFile(roomId: string): FileReading {
    const path = this.#path(roomId);
    try {
      const { size, mtimeMs } = statSync(path);
      if (size > MAX_FILE_BYTES) {
        const problem = 'El archivo es demasiado grande.';
        return { kind: 'read', fingerprint: `${size}-${mtimeMs}`, content: null, problem };
      }
      const bytes = readFileSync(path);
      let content: string;
      try {
        content = normalizeText(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      } catch {
        return { kind: 'read', fingerprint: hash(bytes), content: null, problem: 'El archivo no está guardado como UTF-8.' };
      }
      // Sobre el texto normalizado: un editor puede guardar lo mismo con BOM o CRLF.
      const fingerprint = hash(content);
      try {
        validateDocument(content);
      } catch (error) {
        return { kind: 'read', fingerprint, content: null, problem: (error as Error).message };
      }
      return { kind: 'read', fingerprint, content, problem: null };
    } catch (error) {
      return { kind: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable' };
    }
  }

  #requireSameFile(roomId: string, fingerprint: string) {
    const reading = this.#readFile(roomId);
    if (reading.kind !== 'read' || reading.fingerprint !== fingerprint) {
      throw new RequestError(409, 'El archivo volvió a cambiar. Revisá la diferencia de nuevo.');
    }
    return reading;
  }

  #describeFile(roomId: string): DocumentFile {
    const { version, content } = this.#current(roomId);
    const reading = this.#readFile(roomId);
    if (reading.kind === 'unreadable') return { state: 'outdated' };
    if (reading.kind === 'missing') return { state: version === 0 ? 'synced' : 'outdated' };
    if (reading.content === content) return { state: 'synced' };
    if (reading.fingerprint === this.#exportedFingerprint(roomId)) return { state: 'outdated' };
    return {
      state: 'changed',
      fingerprint: reading.fingerprint,
      content: reading.content,
      problem: reading.problem,
    };
  }

  #exportedFingerprint(roomId: string): string | null {
    const row = this.#db.prepare('SELECT fingerprint FROM doc_files WHERE room_id = ?').get(roomId);
    return (row?.fingerprint as string | undefined) ?? null;
  }

  #rememberFile(roomId: string, version: number, fingerprint: string): void {
    this.#db
      .prepare('INSERT OR REPLACE INTO doc_files (room_id, version, fingerprint) VALUES (?, ?, ?)')
      .run(roomId, version, fingerprint);
  }

  // Solo pisa el archivo si es el último que escribió la app: cualquier otro texto lo puso la persona.
  #export(roomId: string): void {
    const { version, content } = this.#current(roomId);
    const path = this.#path(roomId);
    this.#pending.delete(roomId);
    try {
      const reading = this.#readFile(roomId);
      if (reading.kind === 'unreadable') throw new Error('No se pudo leer el archivo.');
      if (reading.kind === 'read') {
        if (reading.content === content) {
          this.#rememberFile(roomId, version, reading.fingerprint);
          return;
        }
        if (reading.fingerprint !== this.#exportedFingerprint(roomId)) return;
      }
      if (version === 0) {
        rmSync(path, { force: true });
        return;
      }
      const temporary = `${path}.tmp`;
      writeFileSync(temporary, content);
      renameSync(temporary, path);
      this.#rememberFile(roomId, version, hash(content));
    } catch (error) {
      if (!this.#pending.size) console.error(`No se pudo actualizar ${path}:`, (error as Error).message);
      this.#pending.add(roomId);
      this.#scheduleRetry();
    }
  }

  #scheduleRetry(): void {
    clearTimeout(this.#retry);
    this.#retry = setTimeout(() => {
      for (const roomId of [...this.#pending]) this.#export(roomId);
    }, RETRY_MS).unref();
  }
}
