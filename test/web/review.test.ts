import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { ChangeKind, PendingChange, PendingChanges, Room, Run } from '../../src/shared/types.ts';
import { following, mount, outline, settled, web } from './mount.ts';

const { ChangesTab } = await web<typeof import('../../src/web/ChangesTab.tsx')>('ChangesTab.tsx');
const { Review } = await web<typeof import('../../src/web/Review.tsx')>('Review.tsx');
const { describeClosing } = await web<typeof import('../../src/web/review.ts')>('review.ts');
const { useTexts } = await web<typeof import('../../src/web/useTexts.ts')>('useTexts.ts');

type Answer = () => Response | Promise<Response>;
type Speak = ReturnType<typeof following>;
type Refused = Parameters<typeof refusal> extends [number, ...infer Call] ? Call : never;
type Lines = string[];

const es = {
  title: 'Cambios',
  loading: 'Cargando…',
  unreadable: 'No se pudieron leer los cambios.',
  conflict: (reason: string) => `Conflicto: ${reason}`,
  none: 'No hay cambios pendientes.',
  noneAskEditor: (name: string) => `No hay cambios pendientes. Pedile a ${name} que modifique algo del repo.`,
  unapplied: (count: number) => `${count} ${count === 1 ? 'archivo' : 'archivos'} sin aplicar. Tu carpeta sigue igual.`,
  proposed: (name: string) => `${name} propuso un mensaje para commitearlos.`,
  kinds: { created: 'Nuevo', modified: 'Modificado', deleted: 'Borrado' } as Record<ChangeKind, string>,
  and: (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${/^h?i/i.test(names.at(-1)!) ? 'e' : 'y'} ${names.at(-1)}`),
  tabSensitive: 'Otras herramientas lo ejecutan u obedecen: revisalo bien',
  open: 'Revisar y aplicar',
  titleWithFiles: (count: number) => `Cambios en ${count} ${count === 1 ? 'archivo' : 'archivos'}`,
  expandAll: 'Abrir todos',
  collapseAll: 'Plegar todos',
  close: 'Cerrar',
  backToRun: 'Volver al permiso',
  seeNewRun: 'Ver el nuevo permiso',
  files: 'Archivos',
  removed: (paths: string[], more = 0) => `${paths.length + more === 1 ? 'Ya no está' : 'Ya no están'}: ${es.and(more ? [...paths, `${more} más`] : paths)}.`,
  groups: { fresh: 'Cambió desde que lo viste', look: 'Para mirar bien', rest: 'El resto' },
  added: 'Se sumó',
  notes: { conflict: 'Conflicto', deleted: 'Borra el archivo', sensitive: 'Lo usan otras herramientas', committed: 'Ya tenía cambios tuyos' },
  discard: 'Descartar',
  discardOf: (path: string) => `Descartar los cambios de ${path}`,
  confirmDiscard: 'Sí, descartar',
  confirmDiscardOf: (path: string) => `Sí, descartar los cambios de ${path}`,
  keep: 'Volver',
  ask: 'Pedir ajuste',
  askOf: (path: string) => `Pedir un ajuste en ${path}`,
  change: {
    created: (who: string, reason: string) => `Nuevo, de ${who}. ${reason}`,
    modified: (who: string, reason: string) => `Modificado por ${who}. ${reason}`,
    deleted: (who: string, reason: string) => `Borrado por ${who}. ${reason}`,
  } as Record<ChangeKind, (who: string, reason: string) => string>,
  addedSince: 'Se sumó desde que abriste la revisión.',
  sensitive: 'Otras herramientas lo ejecutan u obedecen: revisalo bien.',
  committed: 'Ya tenía cambios tuyos sin commitear: un commit se los lleva también. Ver todo lo que entraría',
  empty: 'Archivo vacío.',
  difference: 'Diferencia',
  changed: 'cambió en tu carpeta',
  readOnly: 'es de solo lectura',
  stale: 'Los cambios ya no son los que estabas viendo. Revisalos de nuevo.',
  notPending: 'Ese archivo no tiene cambios pendientes.',
  turnRunning: 'Se aplican o descartan sin ningún turno en curso: esperá a que termine, o cortalo.',
  nonePending: 'No hay cambios pendientes.',
};

type Said = typeof es;

const en: Said = {
  title: 'Changes',
  loading: 'Loading…',
  unreadable: "Couldn't read the changes.",
  conflict: (reason) => `Conflict: ${reason}`,
  none: 'There are no pending changes.',
  noneAskEditor: (name) => `There are no pending changes. Ask ${name} to change something in the repo.`,
  unapplied: (count) => `${count} ${count === 1 ? 'file' : 'files'} with unapplied changes. Your folder is unchanged.`,
  proposed: (name) => `${name} proposed a commit message for these changes.`,
  kinds: { created: 'New', modified: 'Modified', deleted: 'Deleted' },
  and: (names) => (names.length < 2 ? names.join('') : names.length === 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`),
  tabSensitive: 'Other tools run this file or follow its instructions: review it carefully',
  open: 'Review and apply',
  titleWithFiles: (count) => `Changes in ${count} ${count === 1 ? 'file' : 'files'}`,
  expandAll: 'Expand all',
  collapseAll: 'Collapse all',
  close: 'Close',
  backToRun: 'Back to the request',
  seeNewRun: 'See the new request',
  files: 'Files',
  removed: (paths, more = 0) => `No longer pending: ${en.and(more ? [...paths, `${more} more`] : paths)}.`,
  groups: { fresh: 'Changed since you last looked', look: 'Look closely', rest: 'The rest' },
  added: 'Added',
  notes: { conflict: 'Conflict', deleted: 'Deletes the file', sensitive: 'Used by other tools', committed: 'Has your uncommitted changes' },
  discard: 'Discard',
  discardOf: (path) => `Discard the changes to ${path}`,
  confirmDiscard: 'Yes, discard',
  confirmDiscardOf: (path) => `Yes, discard the changes to ${path}`,
  keep: 'Go back',
  ask: 'Request a change',
  askOf: (path) => `Request a change to ${path}`,
  change: {
    created: (who, reason) => `Created by ${who}. ${reason}`,
    modified: (who, reason) => `Modified by ${who}. ${reason}`,
    deleted: (who, reason) => `Deleted by ${who}. ${reason}`,
  },
  addedSince: 'Added since you opened the review.',
  sensitive: 'Other tools run this file or follow its instructions: review it carefully.',
  committed: 'This file already had your uncommitted changes: a commit will include them too. See everything that would be committed',
  empty: 'Empty file.',
  difference: 'Difference',
  changed: 'it changed in your folder',
  readOnly: 'it is read-only',
  stale: 'The changes are no longer the ones you were looking at. Check them again.',
  notPending: 'That file has no pending changes.',
  turnRunning: 'Changes can only be applied or discarded when no turn is in progress. Wait for the current turn to finish, or skip it.',
  nonePending: 'There are no pending changes.',
};

const URL = '/api/rooms/plan/changes';
const REPO = 'C:\\Salas\\repo';
const REASON = 'Lo corrige';

const file = (path: string, over: Partial<PendingChange> = {}): PendingChange => ({
  path, kind: 'modified', before: 'a\n', after: 'b\n', authors: ['Ana'], reason: REASON, sensitive: false, conflict: null, committed: null, ...over,
});
const CLASH = file('choque.ts', { conflict: refusal(409, 'conflict_changed').problem, authors: ['Ana', 'Beto'] });
const MINE = file('mio.ts', { committed: 'antes\n' });
const TOOLS = file('package.json', { sensitive: true, authors: ['Ana', 'Beto', 'Caro'] });
const REST = file('src/web/resto.ts');
const BLANK = file('vacio.ts', { kind: 'created', before: '', after: '' });
const GONE = file('viejo.ts', { kind: 'deleted', before: 'x\n', after: '' });
const FILES = [CLASH, MINE, TOOLS, REST, BLANK, GONE];

const view = (files: PendingChange[], token = 't1'): PendingChanges => ({ token, head: 'h1', files });
const room = (over: Partial<Room> = {}) =>
  ({
    id: 'plan', repoVersion: 1, repo: REPO, editor: 'ana', turn: null, blind: false, paused: false, status: 'idle', proposal: null,
    participants: [{ id: 'ana', name: 'Ana', adapter: 'claude-code', muted: false }, { id: 'human', name: 'Ada', adapter: 'human' }],
    rules: { unlimited: true, maxAgentMessagesPerRound: 10 }, roundMessages: 0, commands: [], run: null, ...over,
  }) as unknown as Room;
const pendingRun = (id: string) => ({ id, state: 'pending' }) as Run;

const answer = (body: unknown, status = 200): Answer => () => Response.json(body, { status });
const coded = (status: number, ...call: Refused): Answer => answer(refusal(status, ...call).problem, status);

function held() {
  let release!: (answer: Answer) => void;
  const waiting = new Promise<Answer>((resolve) => (release = resolve));
  return { answer: (async () => (await waiting)()) as Answer, release };
}

function network(t: TestContext, now: PendingChanges) {
  const net = {
    sent: [] as string[],
    now,
    next: [] as Answer[],
    asked: (...expected: string[]) => assert.deepEqual(net.sent.splice(0), expected),
  };
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    net.sent.push(body === undefined ? `${method} ${url}` : `${method} ${url} ${body}`);
    return (net.next.shift() ?? answer(net.now))();
  });
  return net;
}

const press = async (button: Element) => {
  await act(async () => (button as HTMLElement).click());
  await settled();
};

// La prueba lleva el reloj: el medio segundo que esperan los botones de un archivo no pasa de verdad, y su borde es exacto.
function patient(t: TestContext) {
  let now = 1_000;
  t.mock.method(performance, 'now', () => now);
  const pass = (ms: number) => void (now += ms);
  const click = async (button: Element) => {
    await settled();
    pass(600);
    await press(button);
  };
  return { pass, click };
}

// El árbol saldría igual aunque algo se hubiera vuelto a montar: lo que devuelve kept se compara como objeto.
async function said<T>(speak: Speak, read: () => T, expected: (P: Said) => T, kept: () => unknown[] = () => []) {
  const before = kept();
  const same = () => {
    const now = kept();
    return now.length === before.length && now.every((each, index) => each === before[index]);
  };
  assert.deepEqual(read(), expected(es));
  await speak('en');
  assert.deepEqual(read(), expected(en));
  assert.ok(same(), 'al pasar al inglés se perdió algo');
  await speak('es');
  assert.deepEqual(read(), expected(es));
  assert.ok(same(), 'al volver al español se perdió algo');
}

const within = (head: string, ...below: (string | Lines)[]): Lines => [head, ...below.flat().map((line) => `  ${line}`)];

async function tabStage(t: TestContext, first: Room) {
  let set!: (next: Room) => void;
  let reviews = 0;
  function Stage() {
    const [shown, setShown] = useState(first);
    set = setShown;
    return createElement(ChangesTab, { room: shown, onReview: () => void reviews++ });
  }
  const { container } = await mount(t, createElement(Stage));
  await settled();
  return {
    shown: () => [...container.children].flatMap((each) => outline(each)),
    arrive: async (next: Room) => {
      await act(() => set(next));
      await settled();
    },
    open: () => container.querySelector('button.primary')!,
    reviews: () => reviews,
  };
}

const tabRow = (P: Said, { path, kind, authors, sensitive }: PendingChange, conflict?: string) =>
  within(
    'li.change',
    `span.mono "${path}"`,
    `span.muted "${P.kinds[kind]} · ${P.and(authors)}"`,
    ...(conflict ? [`span.error "${P.conflict(conflict)}"`] : []),
    ...(sensitive ? [`span.sensitive "${P.tabSensitive}"`] : []),
  );
const tab = (P: Said, about: string[], rows: Lines[] = []): Lines => [
  ...within('div', `h2 "${P.title}"`, ...about.map((text) => `p.muted "${text}"`)),
  ...(rows.length > 0 ? [...within('ul.section-list', ...rows), `button.primary "${P.open}"`] : []),
];

test('la pestaña «Cambios» dice lo que hay pendiente en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t, view([]));
  const first = held();
  net.next.push(first.answer);
  const { shown, arrive, open, reviews } = await tabStage(t, room({ editor: null }));
  await said(speak, shown, (P) => [`p.muted[role="status"] "${P.loading}"`]);
  first.release(answer({ message: 'No anda.' }, 500));
  await settled();
  await said(speak, shown, (P) => [`p.muted[role="status"] "${P.unreadable}"`]);
  net.asked(`GET ${URL}`);

  await arrive(room({ editor: null, repoVersion: 2 }));
  await said(speak, shown, (P) => tab(P, [P.none]));
  await arrive(room({ repoVersion: 3 }));
  await said(speak, shown, (P) => tab(P, [P.noneAskEditor('Ana')]));

  const odd = file('raro.ts', { authors: ['Ana', 'Inés'], conflict: { message: 'algo que la pantalla no conoce', code: 'conflict_de_otra_version' } });
  net.now = view([odd]);
  await arrive(room({ repoVersion: 4, proposal: { by: 'Beto', message: 'fix: algo' } }));
  await said(speak, shown, (P) => tab(P, [P.unapplied(1), P.proposed('Beto')], [tabRow(P, odd, 'algo que la pantalla no conoce')]));

  net.now = view(FILES);
  await arrive(room({ repoVersion: 5 }));
  await said(
    speak,
    shown,
    (P) => tab(P, [P.unapplied(6)], [tabRow(P, CLASH, P.changed), tabRow(P, MINE), tabRow(P, TOOLS), tabRow(P, REST), tabRow(P, BLANK), tabRow(P, GONE)]),
    () => [open()],
  );
  net.asked(`GET ${URL}`, `GET ${URL}`, `GET ${URL}`, `GET ${URL}`);

  await press(open());
  assert.equal(reviews(), 1);
  net.asked();
});

async function reviewStage(t: TestContext, first: Room, fromRun: string | null = null) {
  let set!: (next: Room) => void;
  let reveal!: (next: boolean) => void;
  const asked: string[] = [];
  function Stage() {
    useTexts();
    const [shown, setShown] = useState(first);
    const [visible, setVisible] = useState(true);
    set = setShown;
    reveal = setVisible;
    return createElement(Review, {
      room: shown,
      shown: visible,
      className: visible ? '' : ' side-closed',
      closeLabel: describeClosing(fromRun, shown.run),
      onAsk: (name: string, path: string) => void asked.push(`${name} ${path}`),
      onClose: () => {},
      onDone: () => {},
    });
  }
  t.after(() => localStorage.clear());
  const { container } = await mount(t, createElement(Stage));
  await settled();
  await settled();
  const one = (selector: string) => container.querySelector(selector)!;
  const fileOf = (path: string) => one(`section.review-file[aria-label="${path}"]`);
  return {
    container,
    asked,
    one,
    fileOf,
    head: () => outline(one('.review-head')),
    region: () => outline(one('.review-files'))[0],
    files: () => [...one('.review-files').children].flatMap((each) => outline(each)),
    actionsOf: (path: string) => [...fileOf(path).querySelectorAll('.review-file-actions > *')].flatMap((each) => outline(each)),
    alert: () => container.querySelector('footer p.error')?.textContent ?? null,
    toggleOf: (path: string) => fileOf(path).querySelector('button.review-toggle')!,
    action: (path: string, at: number) => fileOf(path).querySelectorAll('.review-file-actions button')[at]!,
    arrive: async (next: Room) => {
      await act(() => set(next));
      await settled();
      await settled();
    },
    show: async (next: boolean) => {
      await act(() => reveal(next));
      await settled();
    },
  };
}

const head = (P: Said, total: number, { toggle, close = P.close }: { toggle?: string; close?: string } = {}) =>
  within(
    'header.review-head',
    within('div', `h2[id="review-title"][tabindex="-1"] "${total > 0 ? P.titleWithFiles(total) : P.title}"`, `div.review-repo[title="${REPO}"] "${REPO}"`),
    ...(toggle ? [`button.plain "${toggle}"`] : []),
    `button.plain "${close}"`,
  );

const ARROW = within(
  'svg[aria-hidden="true"][width="10"][height="10"][viewBox="0 0 10 10"][fill="none"][stroke="currentColor"][stroke-width="1.4"]',
  'path[d="M3.5 1.5 7 5 3.5 8.5"]',
);
const numbered = (...rows: [kind: 'removed' | 'added', number: string, text: string][]) =>
  within(
    'div.diff.numbered',
    ...rows.map(([kind, number, text]) =>
      within(`div.${kind}`, `span.line-number[aria-hidden="true"]${number && ` "${number}"`}`, `span.line-sign "${kind === 'added' ? '+' : '−'}"`, `span "${text}"`),
    ),
  );
const A_TO_B = numbered(['removed', '', 'a'], ['added', '1', 'b']);

interface Shown {
  notes?: [text: string, danger?: boolean];
  actions?: Lines;
  detail?: Lines;
  body?: Lines;
}

function fileRow({ path, reason, before, after }: PendingChange, { notes, actions, detail, body }: Shown = {}): Lines {
  const open = detail !== undefined;
  const start = path.lastIndexOf('/') + 1;
  const lines = (text: string) => (text === '' ? 0 : text.split('\n').length - 1);
  return within(
    `section.review-file[aria-label="${path}"]`,
    within(
      'div.review-file-head',
      within(
        `button.review-toggle[title="${path}"][aria-expanded="${open}"]`,
        ARROW,
        within('span.review-path', within('span', `bdi[dir="ltr"]${start ? ` "${path.slice(0, start)}"` : ''}`), `span "${path.slice(start)}"`),
        `span.review-about${open ? '' : ` "${reason}"`}`,
        ...(!open && notes ? [`span.review-notes.${notes[1] ? 'danger' : 'sensitive'} "${notes[0]}"`] : []),
        within('span.review-count', `span "+${lines(after)}"`, '" "', `span "−${lines(before)}"`),
      ),
      actions ? within('div.review-file-actions', actions) : 'div.review-file-actions',
    ),
    ...(detail ? [within('div.review-detail', `p.review-full-path.mono "${path}"`, detail), body ?? A_TO_B] : []),
  );
}

const actions = (P: Said, path: string, { ask = true, blocked = false } = {}): Lines => [
  ...(ask ? [`button.plain[aria-label="${P.askOf(path)}"] "${P.ask}"`] : []),
  `button.plain.danger[aria-label="${P.discardOf(path)}"]${blocked ? '[disabled=""]' : ''} "${P.discard}"`,
];
const confirming = (P: Said, path: string): Lines => [`button.plain.danger[aria-label="${P.confirmDiscardOf(path)}"] "${P.confirmDiscard}"`, `button.plain "${P.keep}"`];
const changeOf = (P: Said, { kind, authors, reason }: PendingChange) => `p "${P.change[kind](P.and(authors), reason)}"`;
const opened = (P: Said, each: PendingChange, more: Lines = [], body?: Lines): Shown => ({
  actions: actions(P, each.path),
  detail: [changeOf(P, each), ...more],
  ...(body && { body }),
});
const group = (P: Said, key: keyof Said['groups'], total: number) => `h3.review-group "${P.groups[key]} (${total})"`;
const kept = (P: Said, open: boolean, ...lines: string[]) =>
  within(
    `details${open ? '[open=""]' : ''}`,
    `summary.sensitive "${P.committed}"`,
    within(`div.diff[role="region"][tabindex="0"][aria-label="${P.difference}"]`, ...lines),
  );

const clash = (P: Said) => opened(P, CLASH, [`p.error "${P.conflict(P.changed)}"`]);
const gone = (P: Said) => opened(P, GONE, [], numbered(['removed', '', 'x']));
const tools = (P: Said) => opened(P, TOOLS, [`p.sensitive "${P.sensitive}"`]);

test('la revisión nombra sus grupos, sus archivos y lo que hay que mirar en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t, view(FILES));
  const first = held();
  net.next.push(first.answer);
  const { one, fileOf, head: shownHead, region, files, toggleOf, arrive } = await reviewStage(t, room());
  const waiting = () => [shownHead(), outline(one('p.review-detail'))];
  await said(speak, waiting, (P) => [head(P, 0), [`p.review-detail[role="status"] "${P.loading}"`]]);
  first.release(answer({ message: 'No anda.' }, 500));
  await settled();
  await said(speak, waiting, (P) => [head(P, 0), [`p.review-detail[role="status"] "${P.unreadable}"`]]);
  net.asked(`GET ${URL}`);

  await arrive(room({ repoVersion: 2 }));
  net.asked(`GET ${URL}`);
  await said(speak, region, (P) => `div.review-files[role="region"][tabindex="0"][aria-label="${P.files}"]`, () => [one('.review-files')]);
  const all = () => [shownHead(), files()];
  (toggleOf('mio.ts') as HTMLElement).focus();
  one('.review-files').scrollTop = 40;
  await said(
    speak,
    all,
    (P) => [
      head(P, 6, { toggle: P.expandAll }),
      [
        group(P, 'look', 4),
        ...fileRow(CLASH, clash(P)),
        ...fileRow(GONE, gone(P)),
        ...fileRow(TOOLS, tools(P)),
        ...fileRow(MINE, { notes: [P.notes.committed] }),
        group(P, 'rest', 2),
        ...fileRow(REST),
        ...fileRow(BLANK),
      ],
    ],
    () => [one('h2'), one('h3'), fileOf('choque.ts'), fileOf('vacio.ts'), document.activeElement, toggleOf('mio.ts'), one('.review-files').scrollTop],
  );

  await press(one('.review-head button'));
  const details = () => fileOf('mio.ts').querySelector('details')!;
  details().open = true;
  await said(
    speak,
    all,
    (P) => [
      head(P, 6, { toggle: P.collapseAll }),
      [
        group(P, 'look', 4),
        ...fileRow(CLASH, clash(P)),
        ...fileRow(GONE, gone(P)),
        ...fileRow(TOOLS, tools(P)),
        ...fileRow(MINE, opened(P, MINE, kept(P, true, 'div.removed "− antes"', 'div.added "+ b"'))),
        group(P, 'rest', 2),
        ...fileRow(REST, opened(P, REST)),
        ...fileRow(BLANK, opened(P, BLANK, [], [`p.review-detail "${P.empty}"`])),
      ],
    ],
    () => [details(), details().open, fileOf('mio.ts'), fileOf('mio.ts').querySelector('.diff')],
  );

  await press(one('.review-head button'));
  await said(speak, all, (P) => [
    head(P, 6, { toggle: P.expandAll }),
    [
      group(P, 'look', 4),
      ...fileRow(CLASH, { notes: [P.notes.conflict, true] }),
      ...fileRow(GONE, { notes: [P.notes.deleted] }),
      ...fileRow(TOOLS, { notes: [P.notes.sensitive] }),
      ...fileRow(MINE, { notes: [P.notes.committed] }),
      group(P, 'rest', 2),
      ...fileRow(REST),
      ...fileRow(BLANK),
    ],
  ]);
  net.asked();
});

test('lo que se sumó, lo que cambió y lo que ya no está se dicen en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t, view(FILES));
  const { one, files, head: shownHead, fileOf, toggleOf, arrive } = await reviewStage(t, room());
  const all = () => [shownHead(), files()];
  const refresh = () => press(one('footer p[role="status"] button'));
  const fresh = file('nuevo.ts', { kind: 'created', before: '', after: 'n\n' });
  const every = file('todo.ts', { kind: 'deleted', before: 'x\n', after: '', sensitive: true, committed: 'antes\n', conflict: refusal(409, 'conflict_read_only').problem });
  const moved = { ...REST, after: 'c\n' };
  const gone = ['mio.ts', 'package.json', 'vacio.ts', 'viejo.ts'];
  const lost = (P: Said) => `p.review-detail[title="${gone.join('\n')}"] "${P.removed(gone.slice(0, 3), 1)}"`;
  const everyNotes = (P: Said): [string, boolean] => [[P.added, P.notes.conflict, P.notes.deleted, P.notes.sensitive, P.notes.committed].join(' · '), true];

  net.now = view([CLASH, fresh, moved, every], 't2');
  await arrive(room({ repoVersion: 2 }));
  one('.review-files').scrollTop = 40;
  await refresh();
  assert.ok(document.activeElement === toggleOf('nuevo.ts'));
  assert.equal(one('.review-files').scrollTop, 0);
  await said(
    speak,
    all,
    (P) => [
      head(P, 4, { toggle: P.collapseAll }),
      [
        lost(P),
        group(P, 'fresh', 3),
        ...fileRow(fresh, opened(P, fresh, [`p "${P.addedSince}"`], numbered(['added', '1', 'n']))),
        ...fileRow(moved, opened(P, moved, [], numbered(['removed', '', 'a'], ['added', '1', 'c']))),
        ...fileRow(
          every,
          opened(
            P,
            every,
            [`p "${P.addedSince}"`, `p.error "${P.conflict(P.readOnly)}"`, `p.sensitive "${P.sensitive}"`, ...kept(P, false, 'div.removed "− antes"')],
            numbered(['removed', '', 'x']),
          ),
        ),
        group(P, 'look', 1),
        ...fileRow(CLASH, clash(P)),
      ],
    ],
    () => [one('p.review-detail'), one('h3'), fileOf('nuevo.ts'), fileOf('todo.ts')],
  );

  await press(one('.review-head button'));
  await said(speak, all, (P) => [
    head(P, 4, { toggle: P.expandAll }),
    [
      lost(P),
      group(P, 'fresh', 3),
      ...fileRow(fresh, { notes: [P.added] }),
      ...fileRow(moved),
      ...fileRow(every, { notes: everyNotes(P) }),
      group(P, 'look', 1),
      ...fileRow(CLASH, { notes: [P.notes.conflict, true] }),
    ],
  ]);

  net.now = view([CLASH, fresh, moved], 't3');
  await arrive(room({ repoVersion: 3 }));
  await refresh();
  assert.ok(document.activeElement === toggleOf('choque.ts'));
  await said(speak, all, (P) => [
    head(P, 3, { toggle: P.expandAll }),
    [
      `p.review-detail[title="todo.ts"] "${P.removed(['todo.ts'])}"`,
      group(P, 'look', 1),
      ...fileRow(CLASH, { notes: [P.notes.conflict, true] }),
      group(P, 'rest', 2),
      ...fileRow(fresh),
      ...fileRow(moved),
    ],
  ]);
  net.asked(`GET ${URL}`, `GET ${URL}`, `GET ${URL}`);
});

test('descartar un archivo se confirma, se rechaza y se pide en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const { pass, click } = patient(t);
  const a = file('a.ts');
  const b = file('src/b.ts');
  const net = network(t, view([a, b]));
  const { one, asked, fileOf, files, head: shownHead, actionsOf, alert, action, arrive } = await reviewStage(t, room());
  const discarding = `POST ${URL}/discard ${JSON.stringify({ token: 't1', path: 'a.ts' })}`;
  const focused = () => document.activeElement;
  net.asked(`GET ${URL}`);

  await said(speak, files, (P) => [...fileRow(a, opened(P, a)), ...fileRow(b, opened(P, b))]);
  await click(action('a.ts', 0));
  assert.deepEqual(asked, ['Ana a.ts']);

  await click(action('a.ts', 1));
  await said(
    speak,
    () => [actionsOf('a.ts'), actionsOf('src/b.ts'), focused()?.textContent, alert()],
    (P) => [confirming(P, 'a.ts'), actions(P, 'src/b.ts'), P.keep, null],
    () => [action('a.ts', 0), action('a.ts', 1), focused(), fileOf('a.ts')],
  );

  // Con la espera de la confirmación ya vencida, lo único que frena estos clics es el cambio de idioma.
  await settled();
  pass(600);
  await speak('en');
  await settled();
  await press(action('a.ts', 0));
  pass(499);
  await press(action('a.ts', 0));
  net.asked();
  pass(1);
  net.next.push(coded(409, 'changes_stale'));
  await press(action('a.ts', 0));
  net.asked(discarding);
  assert.equal(alert(), en.stale);
  await speak('es');
  assert.equal(alert(), es.stale);
  assert.deepEqual(actionsOf('a.ts'), confirming(es, 'a.ts'));

  // Un clic que empezó antes del cambio no cuenta, por más que se suelte después de la espera. Con la barra espaciadora, tampoco.
  const starts = [new window.Event('pointerdown', { bubbles: true }), new window.KeyboardEvent('keydown', { key: ' ', bubbles: true })];
  for (const [index, start] of starts.entries()) {
    await settled();
    pass(600);
    await act(async () => void action('a.ts', 0).dispatchEvent(start));
    pass(1);
    await speak(index === 0 ? 'en' : 'es');
    await settled();
    pass(600);
    await press(action('a.ts', 0));
    net.asked();
  }

  for (const [status, code, phrase] of [[404, 'change_not_pending', 'notPending'], [409, 'changes_turn_running', 'turnRunning'], [409, 'changes_none', 'nonePending']] as const) {
    net.next.push(coded(status, code));
    await click(action('a.ts', 0));
    await said(speak, alert, (P) => P[phrase]);
  }
  net.asked(discarding, discarding, discarding);

  await settled();
  pass(600);
  await act(async () => void action('a.ts', 1).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await settled();
  await said(speak, () => [actionsOf('a.ts'), focused()?.textContent], (P) => [actions(P, 'a.ts'), P.discard], () => [focused(), action('a.ts', 1)]);

  await arrive(room({ editor: null, turn: { id: 't', agentId: 'ana', startedAt: '' } }));
  await said(speak, () => actionsOf('a.ts'), (P) => actions(P, 'a.ts', { ask: false, blocked: true }));
  await arrive(room());

  await click(action('a.ts', 1));
  net.now = view([b], 't2');
  await click(action('a.ts', 0));
  net.asked(discarding);
  await said(speak, () => [shownHead(), files(), alert()], (P) => [head(P, 1), fileRow(b, opened(P, b)), null], () => [one('h2'), fileOf('src/b.ts')]);
});

test('la revisión escondida cambia de idioma sin perder lo abierto, la posición ni lo que se estaba confirmando', async (t) => {
  const speak = following(t);
  const { pass, click } = patient(t);
  const a = file('a.ts');
  const b = file('src/b.ts');
  const net = network(t, view([a, b]));
  const { one, fileOf, files, toggleOf, action, alert, show } = await reviewStage(t, room());
  await press(toggleOf('src/b.ts'));
  await click(action('a.ts', 1));
  one('.review-files').scrollTop = 40;
  const held = () => [fileOf('a.ts'), fileOf('src/b.ts'), action('a.ts', 0), action('a.ts', 1), one('.review-files').scrollTop];
  const before = held();
  const same = () => held().every((each, index) => each === before[index]);
  const shown = (P: Said) => [...fileRow(a, { actions: confirming(P, 'a.ts'), detail: [changeOf(P, a)] }), ...fileRow(b)];
  assert.deepEqual(files(), shown(es));
  net.asked(`GET ${URL}`);

  // Con la espera de la confirmación ya vencida, lo único que frena estos clics es el cambio de idioma que pasó mientras estaba escondida.
  await settled();
  pass(600);
  await show(false);
  await speak('en');
  await settled();
  await show(true);
  assert.deepEqual(files(), shown(en));
  assert.ok(same(), 'escondida y en inglés, se perdió algo');
  assert.ok(document.activeElement === one('h2'));
  await press(action('a.ts', 0));
  pass(499);
  await press(action('a.ts', 0));
  net.asked();
  pass(1);
  net.next.push(coded(409, 'changes_stale'));
  await press(action('a.ts', 0));
  net.asked(`POST ${URL}/discard ${JSON.stringify({ token: 't1', path: 'a.ts' })}`);
  assert.equal(alert(), en.stale);

  await show(false);
  await speak('es');
  await show(true);
  assert.deepEqual(files(), shown(es));
  assert.ok(same(), 'de vuelta en español, se perdió algo');
  assert.equal(alert(), es.stale);
  net.asked();
});

test('el botón que cierra la revisión dice a dónde vuelve en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  network(t, view([file('a.ts')]));
  const { one, head: shownHead, arrive } = await reviewStage(t, room({ run: pendingRun('uno') }), 'uno');
  const close = () => one('.review-head button:last-child');
  await said(speak, shownHead, (P) => head(P, 1, { close: P.backToRun }), () => [close()]);
  await arrive(room({ run: pendingRun('dos') }));
  await said(speak, shownHead, (P) => head(P, 1, { close: P.seeNewRun }), () => [close()]);
  await arrive(room());
  await said(speak, shownHead, (P) => head(P, 1), () => [close()]);
});
