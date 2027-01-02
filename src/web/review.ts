import type { DiffLine } from '../shared/diff.ts';
import { texts, type Texts } from '../shared/texts/index.ts';
import type { CommitProposal, PendingChange, PendingChanges, Room, Run } from '../shared/types.ts';
import type { CommitDraft } from './draft.ts';
import { fold, foldQuery } from './search.ts';

const MAX_OPENED = 3;
const MAX_NAMED = 3;

export interface News {
  changed: string[];
  added: string[];
  removed: string[];
}

// Lo que la persona está mirando. No cambia solo: si los cambios se actualizan, espera a que lo pida.
export interface Reviewed {
  view: PendingChanges;
  open: string[];
  news: News;
}

export interface FileGroup {
  key: keyof Texts['review']['groups'];
  files: PendingChange[];
}

export type Stop = { kind: 'archived' } | { kind: 'turn'; name: string | null } | { kind: 'news'; news: News } | { kind: 'conflict'; paths: string[] };

const NO_NEWS: News = { changed: [], added: [], removed: [] };

const pathOf = ({ path }: PendingChange) => path;

type RunShown = Pick<Run, 'id' | 'state'> | null;

export const returnsToRun = (fromRun: string | null, run: RunShown): run is NonNullable<RunShown> => fromRun !== null && run?.state === 'pending';

// Un agente puede reemplazar su pedido mientras la revisión lo tapa.
export function describeClosing(fromRun: string | null, run: RunShown): string {
  const t = texts();
  if (!returnsToRun(fromRun, run)) return t.actions.close;
  return run.id === fromRun ? t.review.backToRun : t.review.seeNewRun;
}

// De lo más grave a lo menos: en ese orden se listan los archivos y se leen los motivos de cada uno.
const REASONS: [applies: (file: PendingChange) => boolean, note: keyof Texts['review']['file']['notes']][] = [
  [({ conflict }) => conflict !== null, 'conflict'],
  [({ kind }) => kind === 'deleted', 'deleted'],
  [({ sensitive }) => sensitive, 'sensitive'],
  [({ committed }) => committed !== null, 'committed'],
];

export function whyLook(file: PendingChange): string[] {
  const { notes } = texts().review.file;
  return REASONS.filter(([applies]) => applies(file)).map(([, note]) => notes[note]);
}

const rankOf = (file: PendingChange) => REASONS.findIndex(([applies]) => applies(file));

const toLookAt = (files: PendingChange[]): PendingChange[] =>
  files.filter((file) => rankOf(file) >= 0).sort((one, other) => rankOf(one) - rankOf(other));

const sameContent = (one: PendingChange, other: PendingChange) =>
  one.path === other.path && one.kind === other.kind && one.before === other.before && one.after === other.after;

// Cada lectura trae su propio objeto: dos conflictos son el mismo si dicen lo mismo.
const sameFolder = (one: PendingChange, other: PendingChange) =>
  one.conflict?.message === other.conflict?.message && one.committed === other.committed;

export function newsBetween(seen: PendingChanges, now: PendingChanges): News {
  const known = new Map(seen.files.map((file) => [file.path, file]));
  const left = new Set(now.files.map(pathOf));
  const changed = now.files.filter((file) => {
    const before = known.get(file.path);
    return before && !(sameContent(before, file) && sameFolder(before, file));
  });
  return {
    changed: changed.map(pathOf),
    added: now.files.filter(({ path }) => !known.has(path)).map(pathOf),
    removed: seen.files.map(pathOf).filter((path) => !left.has(path)),
  };
}

// Con el mismo token los archivos son los mismos, pero no cuenta los conflictos, lo que no está commiteado ni la rama.
const isOutdated = (seen: PendingChanges, now: PendingChanges): boolean =>
  seen.token !== now.token || seen.head !== now.head || seen.files.some((file, index) => !sameFolder(file, now.files[index]!));

export function startReview(view: PendingChanges): Reviewed {
  const opened = view.files.length <= MAX_OPENED ? view.files : toLookAt(view.files).slice(0, MAX_OPENED);
  return { view, open: opened.map(pathOf), news: NO_NEWS };
}

const stillThere = (paths: string[], { files }: PendingChanges) => paths.filter((path) => files.some((file) => file.path === path));

export function updateReview(seen: Reviewed, now: PendingChanges): Reviewed {
  if (!isOutdated(seen.view, now)) return seen;
  const news = newsBetween(seen.view, now);
  const fresh = [...news.changed, ...news.added].slice(0, MAX_OPENED);
  return { view: now, news, open: [...new Set([...stillThere(seen.open, now), ...fresh])] };
}

// Lo que descartó la persona no es una novedad para ella. Si la respuesta trae algo más, sigue sin verlo.
export function afterDiscarding({ view, open, news }: Reviewed, path: string, now: PendingChanges): Reviewed {
  const files = view.files.filter((file) => file.path !== path);
  const onlyThat = files.length === now.files.length && files.every((file, index) => sameContent(file, now.files[index]!));
  const left = { ...view, files, token: onlyThat ? now.token : view.token };
  return { view: left, open: stillThere(open, left), news: { ...news, changed: stillThere(news.changed, left), added: stillThere(news.added, left) } };
}

export const toggleFile = (reviewed: Reviewed, path: string): Reviewed => ({
  ...reviewed,
  open: reviewed.open.includes(path) ? reviewed.open.filter((other) => other !== path) : [...reviewed.open, path],
});

export const openFile = (reviewed: Reviewed, path: string): Reviewed =>
  reviewed.open.includes(path) ? reviewed : toggleFile(reviewed, path);

export const toggleAll = (reviewed: Reviewed): Reviewed => {
  const all = reviewed.view.files.map(pathOf);
  return { ...reviewed, open: reviewed.open.length === all.length ? [] : all };
};

export function groupFiles({ view: { files }, news }: Reviewed): FileGroup[] {
  const fresh = new Set([...news.changed, ...news.added]);
  const seen = files.filter(({ path }) => !fresh.has(path));
  const groups: FileGroup[] = [
    { key: 'fresh', files: files.filter(({ path }) => fresh.has(path)) },
    { key: 'look', files: toLookAt(seen) },
    { key: 'rest', files: seen.filter((file) => rankOf(file) < 0) },
  ];
  return groups.filter((group) => group.files.length > 0);
}

export function whatStops({ archived, turn, participants }: Pick<Room, 'archived' | 'turn' | 'participants'>, seen: PendingChanges, now: PendingChanges): Stop | null {
  if (archived) return { kind: 'archived' };
  if (turn) return { kind: 'turn', name: participants.find(({ id }) => id === turn.agentId)?.name ?? null };
  if (isOutdated(seen, now)) return { kind: 'news', news: newsBetween(seen, now) };
  const paths = seen.files.filter(({ conflict }) => conflict !== null).map(pathOf);
  return paths.length > 0 ? { kind: 'conflict', paths } : null;
}

export function describeNews({ changed, added, removed }: News): string {
  const t = texts().review.foot.news;
  const counted = [[changed, t.changed], [added, t.added], [removed, t.removed]] as const;
  return counted.flatMap(([paths, say]) => (paths.length > 0 ? [say({ count: paths.length })] : [])).join(', ');
}

export function describeRemoved(paths: string[]): string {
  const t = texts().review;
  const more = paths.length - MAX_NAMED;
  const named = more > 0 ? [...paths.slice(0, MAX_NAMED), t.removedMore({ count: more })] : paths;
  return t.removed({ count: paths.length, paths: named });
}

// Lo que escribió la persona no puede esconderle una propuesta que llegó después.
export const laterProposal = (draft: CommitDraft | null, proposal: CommitProposal | null): CommitProposal | null =>
  draft && proposal && proposal.message !== draft.over && proposal.message !== draft.text ? proposal : null;

export function describeEffect(files: PendingChange[]): string {
  const deleted = files.filter(({ kind }) => kind === 'deleted').length;
  const written = files.length - deleted;
  const t = texts().review.foot.effect;
  if (written === 0) return t.deletes({ count: deleted });
  return deleted > 0 ? t.writesAndDeletes({ count: written, deleted }) : t.writes({ count: written });
}

export const describeChange = ({ kind, authors, reason }: PendingChange): string =>
  texts().review.file.change[kind]({ count: authors.length, authors, reason });

export function countLines(lines: DiffLine[]): { added: number; removed: number } {
  const total = (wanted: DiffLine['kind']) => lines.filter(({ kind }) => kind === wanted).length;
  return { added: total('added'), removed: total('removed') };
}

export function findPaths(paths: string[], typed: string): string[] {
  const query = foldQuery(typed);
  return query ? paths.filter((path) => fold(path).text.includes(query)) : [];
}

export const splitPath = (path: string): { folder: string; name: string } => {
  const start = path.lastIndexOf('/') + 1;
  return { folder: path.slice(0, start), name: path.slice(start) };
};
