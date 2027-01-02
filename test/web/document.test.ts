import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { Problem } from '../../src/shared/texts/errors/kinds.ts';
import type { DocumentVersion, DocumentView, Room } from '../../src/shared/types.ts';
import { following, mount, notLoaded, outline, settled, typeInto, web } from './mount.ts';

const { DocumentTab } = await web<typeof import('../../src/web/DocumentTab.tsx')>('DocumentTab.tsx');
const { writeDraft } = await web<typeof import('../../src/web/draft.ts')>('draft.ts');

type Answer = () => Response | Promise<Response>;
type Speak = ReturnType<typeof following>;
type Refused = Parameters<typeof refusal> extends [number, ...infer Call] ? Call : never;
type Lines = string[];

const es = {
  loading: 'Cargando…',
  unreadable: 'No se pudo leer el documento.',
  answered: 'El servidor respondió 500.',
  noAnswer: 'Salas no contestó.',
  retry: 'Volver a intentar',
  lastChange: (version: number, name: string) => `Versión ${version} · último cambio de ${name}`,
  empty: 'Todavía está vacío. Escribilo vos o pedíselo a un agente.',
  read: 'Leer',
  write: 'Escribir',
  edit: 'Editar',
  resumeDraft: 'Seguir con mi borrador',
  fileOutdated: 'El archivo está atrasado o falta. Se actualiza solo; si lo tenés abierto en otro programa, cerralo.',
  readSection: 'Leer esta sección',
  beforeFirstTitle: 'Antes del primer título',
  justNow: (name: string) => `${name} · recién`,
  lastChangeTitle: 'Último cambio',
  undoToEmpty: 'Deshacer y dejarlo vacío',
  backTo: (version: number) => `Volver a la versión ${version}`,
  history: 'Historial',
  copyFilePath: 'Copiar ruta del archivo',
  difference: 'Diferencia',
  backups: (count: number) => `Respaldos (${count})`,
  backupsLabel: 'Respaldos',
  backupsHelp:
    'Copias de documento.md que Salas apartó al actualizarlo, en la misma carpeta. No las borra sola: si otro programa seguía escribiendo en el archivo, lo que escribió quedó acá.',
  copyPath: 'Copiar ruta',
  remove: 'Borrar',
  removeAll: 'Borrar todos',
  confirmRemoveAll: (count: number) => `Sí, borrar los ${count}`,
  changedTitle: 'El archivo cambió por fuera',
  cannotBring: (reason: string) => `No se puede traer: ${reason}`,
  preview: 'Así quedaría el documento si traés los cambios:',
  bring: 'Traer los cambios',
  discard: 'Descartarlos',
  confirmDiscard: 'Sí, perder lo que cambié en el archivo',
  readerTitle: (version: number) => `Documento · versión ${version}`,
  goToSection: 'Ir a la sección',
  readerText: 'Texto del documento',
  readerEmpty: 'Todavía está vacío.',
  newVersion: 'Hay una versión nueva.',
  newVersionBy: (name: string) => `Hay una versión nueva, de ${name}.`,
  see: 'Ver',
  editorTitle: (version: number) => `Editar · versión ${version}`,
  backToReading: 'Volver a leer',
  editorHelp: 'Cada línea que empieza con ## abre una sección.',
  movedOn: (version: number) => `El documento pasó a la versión ${version}.`,
  movedOnOverDraft: (version: number) => `El documento pasó a la versión ${version}. Esto es lo que cambió; si guardás, tu texto lo reemplaza.`,
  replace: 'Reemplazar con mi texto',
  seeNewVersion: 'Ver la versión nueva',
  discardDraft: 'Descartar mi borrador',
  confirmDiscardDraft: 'Sí, perder mi borrador',
  draftKept: 'Si salís sin guardar, tu borrador queda en esta PC.',
  historyTitle: 'Historial del documento',
  version: (version: number) => `Versión ${version} · `,
  older: 'Ver anteriores',
  close: 'Cerrar',
  save: 'Guardar',
  image: (description: string) => `[imagen: ${description}]`,
  copyCode: 'Copiar',
  copyCodeTitle: 'Copiar el código',
  footnotes: 'Notas al pie',
  notUtf8: 'El archivo no está guardado como UTF-8.',
  repeated: (title: string) => `Hay dos secciones llamadas "${title}".`,
  fileChangedAgain: 'El archivo volvió a cambiar. Revisá la diferencia de nuevo.',
  changed: (version: number) => `El documento cambió: ahora es la versión ${version}. No se guardó nada.`,
  versionMissing: 'Esa versión no existe.',
  notDeleted: (names: string) => `No se pudo borrar ${names}. Si otro programa lo tiene abierto, cerralo y probá de nuevo.`,
  backupMissing: (name: string) => `No existe el respaldo ${name}.`,
  backupChanged: (name: string) => `El respaldo ${name} cambió desde que lo viste. No se borró nada: revisalo de nuevo.`,
  copied: 'Copiado',
};

type Said = typeof es;

const en: Said = {
  loading: 'Loading…',
  unreadable: "Couldn't read the document.",
  answered: 'The server responded with 500.',
  noAnswer: "Salas didn't respond.",
  retry: 'Try again',
  lastChange: (version, name) => `Version ${version} · last change by ${name}`,
  empty: "It's still empty. Write it yourself or ask an agent to.",
  read: 'Read',
  write: 'Write',
  edit: 'Edit',
  resumeDraft: 'Continue my draft',
  fileOutdated: 'The file is out of date or missing. It updates on its own; if you have it open in another program, close it.',
  readSection: 'Read this section',
  beforeFirstTitle: 'Before the first heading',
  justNow: (name) => `${name} · just now`,
  lastChangeTitle: 'Last change',
  undoToEmpty: 'Undo and leave it empty',
  backTo: (version) => `Go back to version ${version}`,
  history: 'History',
  copyFilePath: 'Copy file path',
  difference: 'Difference',
  backups: (count) => `Backups (${count})`,
  backupsLabel: 'Backups',
  backupsHelp:
    "Copies of documento.md that Salas set aside when updating it, in the same folder. Salas doesn't delete them on its own: if another program kept writing to the file, what it wrote ended up here.",
  copyPath: 'Copy path',
  remove: 'Delete',
  removeAll: 'Delete all',
  confirmRemoveAll: (count) => (count === 1 ? 'Yes, delete it' : `Yes, delete all ${count}`),
  changedTitle: 'The file was changed outside Salas',
  cannotBring: (reason) => `It can't be imported: ${reason}`,
  preview: 'This is how the document would look if you import the changes:',
  bring: 'Import the changes',
  discard: 'Discard them',
  confirmDiscard: 'Yes, lose what I changed in the file',
  readerTitle: (version) => `Document · version ${version}`,
  goToSection: 'Go to section',
  readerText: 'Document text',
  readerEmpty: "It's still empty.",
  newVersion: 'There is a new version.',
  newVersionBy: (name) => `There is a new version, by ${name}.`,
  see: 'View',
  editorTitle: (version) => `Edit · version ${version}`,
  backToReading: 'Back to reading',
  editorHelp: 'Each line that starts with ## opens a section.',
  movedOn: (version) => `The document moved on to version ${version}.`,
  movedOnOverDraft: (version) => `The document moved on to version ${version}. This is what changed; if you save, your text replaces it.`,
  replace: 'Replace with my text',
  seeNewVersion: 'See the new version',
  discardDraft: 'Discard my draft',
  confirmDiscardDraft: 'Yes, lose my draft',
  draftKept: 'If you leave without saving, your draft stays on this PC.',
  historyTitle: 'Document history',
  version: (version) => `Version ${version} · `,
  older: 'See earlier',
  close: 'Close',
  save: 'Save',
  image: (description) => `[image: ${description}]`,
  copyCode: 'Copy',
  copyCodeTitle: 'Copy the code',
  footnotes: 'Footnotes',
  notUtf8: "The file isn't saved as UTF-8.",
  repeated: (title) => `There are two sections named "${title}".`,
  fileChangedAgain: 'The file changed once more. Check the difference again.',
  changed: (version) => `The document changed: it is now version ${version}. Nothing was saved.`,
  versionMissing: "That version doesn't exist.",
  notDeleted: (names) => `Couldn't delete ${names}. If another program has it open, close it and try again.`,
  backupMissing: (name) => `The backup ${name} doesn't exist.`,
  backupChanged: (name) => `The backup ${name} changed since you saw it. Nothing was deleted: check it again.`,
  copied: 'Copied',
};

const WHEN = new Date(2026, 11, 1, 12, 4).toISOString();
const SHOWN_WHEN = '1/12/26, 12:04';
const PATH = 'C:\\Salas\\plan\\documento.md';
const BEFORE = '# Plan\n\n## Riesgos\n\nninguno\n';
const TEXT = '# Plan\n\n## Riesgos\n\nuno\n';
const OTHER = '# Plan\n\n## Riesgos\n\ndos\n';
const URL = '/api/rooms/plan/document';
const OLD = { name: 'documento.md.salas-a-1.old', bytes: 512, modifiedAt: WHEN };
const KEPT = { name: 'documento.md.salas-b-2.nuevo', bytes: 1024, modifiedAt: WHEN };
const BY_ANA = { section: 'Riesgos', reason: 'Sumé un riesgo', author: 'ana', authorName: 'Ana', createdAt: WHEN };
const BY_ADA = { section: null, reason: 'Edición desde la app', author: 'ada', authorName: 'Ada', createdAt: WHEN };

const written = (version = 3, changes: Partial<DocumentView> = {}): DocumentView => ({
  version,
  content: TEXT,
  previousContent: BEFORE,
  last: { version, ...BY_ANA },
  sections: [
    { title: null, author: 'ada', authorName: 'Ada', version: 1, changedAt: WHEN },
    { title: 'Riesgos', author: 'ana', authorName: 'Ana', version: 3, changedAt: WHEN },
  ],
  path: PATH,
  file: { state: 'synced' },
  backups: [],
  ...changes,
});
const EMPTY: DocumentView = { version: 0, content: '', previousContent: '', last: null, sections: [], path: PATH, file: { state: 'synced' }, backups: [] };
const room = (documentVersion = 3) => ({ id: 'plan', documentVersion, colors: { ana: '#aa0000' } }) as unknown as Room;

const answer = (body: unknown, status = 200): Answer => () => Response.json(body, { status });
const coded = (status: number, ...call: Refused): Answer => answer(refusal(status, ...call).problem, status);

function held() {
  let release!: (answer: Answer) => void;
  const waiting = new Promise<Answer>((resolve) => (release = resolve));
  return { answer: (async () => (await waiting)()) as Answer, release };
}

function network(t: TestContext, now: DocumentView) {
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

async function stage(t: TestContext, first = room()) {
  let set!: (next: Room) => void;
  function Stage() {
    const [shown, setShown] = useState(first);
    set = setShown;
    return createElement(DocumentTab, { room: shown });
  }
  t.after(() => localStorage.clear());
  const { container } = await mount(t, createElement(Stage));
  await settled();
  const dialog = () => container.querySelector('dialog')!;
  const named = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].filter((each) => each.textContent === text);
  return {
    container,
    dialog,
    arrive: async (documentVersion: number) => {
      await act(() => set(room(documentVersion)));
      await settled();
    },
    tab: () => [...container.children].flatMap((each) => (each.tagName === 'DIALOG' ? [] : outline(each))),
    window: () => outline(dialog()),
    button: (text: string) => named(container, text).find((each) => !each.closest('dialog'))!,
    inWindow: (text: string) => named(dialog(), text)[0]!,
  };
}

const press = async (button: Element) => {
  await act(async () => (button as HTMLElement).click());
  await settled();
};

// Los botones del editor no atienden un clic hasta medio segundo después de su último cambio. La prueba lleva el reloj: no espera, y el borde es exacto.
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

async function said<T>(speak: Speak, read: () => T, expected: (P: Said) => T) {
  assert.deepEqual(read(), expected(es));
  await speak('en');
  assert.deepEqual(read(), expected(en));
  await speak('es');
  assert.deepEqual(read(), expected(es));
}

const within = (head: string, ...below: (string | Lines)[]): Lines => [head, ...below.flat().map((line) => `  ${line}`)];
const problem = (text: string) => `p.error[role="alert"] "${text}"`;
const copy = (label: string, title?: string) => within(`button.${title ? `small[title="${title}"]` : 'secondary'}`, `span[aria-live="polite"] "${label}"`);
const difference = (P: Said, ...lines: string[]) => within(`div.diff[role="region"][tabindex="0"][aria-label="${P.difference}"]`, ...lines);
const SAME = ['div.gap "  ⋯"', 'div.same "  ## Riesgos"', 'div.same "  "'];
const changeOf = (P: Said, before: string, after: string) => difference(P, ...SAME, `div.removed "− ${before}"`, `div.added "+ ${after}"`);

interface Tab {
  version?: number;
  draft?: boolean;
  file?: Lines;
  alert?: string;
  below?: Lines;
}

const tab = (P: Said, { version = 3, draft = false, file = [], alert, below = [] }: Tab = {}): Lines => [
  ...within('div', 'h2 "documento.md"', `p.muted "${P.lastChange(version, 'Ana')}"`),
  ...within('div.row', `button.primary "${P.read}"`, `button.secondary "${draft ? P.resumeDraft : P.edit}"`),
  ...file,
  ...within(
    'ul.section-list',
    within('li', `button.section-title[title="${P.readSection}"] "${P.beforeFirstTitle}"`, `span.muted "${version === 1 ? P.justNow('Ada') : 'Ada'}"`),
    within('li', `button.section-title[title="${P.readSection}"] "Riesgos"`, `span.muted[style="color: #aa0000;"] "${version === 3 ? P.justNow('Ana') : 'Ana'}"`),
  ),
  ...within('section.last-change[aria-labelledby="last-change-title"]', `h2[id="last-change-title"] "${P.lastChangeTitle}"`, 'p.muted "Sumé un riesgo"', changeOf(P, 'ninguno', 'uno')),
  ...(alert ? [problem(alert)] : []),
  `button.secondary "${version === 1 ? P.undoToEmpty : P.backTo(version - 1)}"`,
  `button.secondary "${P.history}"`,
  ...copy(P.copyFilePath),
  ...below,
];

const blank = (P: Said, action: string): Lines => [
  ...within('div', 'h2 "documento.md"', `p.muted "${P.empty}"`),
  ...within('div.row', `button.primary "${action}"`),
  'ul.section-list',
  ...copy(P.copyFilePath),
];

const backupRow = (P: Said, name: string, size: string) =>
  within('li', `span.section-title "${name}"`, `span.muted "${SHOWN_WHEN} · ${size}"`, copy(P.copyPath), `button.small "${P.remove}"`);
const backups = (P: Said, rows: Lines[], last?: string, alert?: string): Lines => [
  `button.secondary[aria-expanded="${last !== undefined}"] "${P.backups(rows.length)}"`,
  ...(last === undefined
    ? []
    : within(`section[aria-label="${P.backupsLabel}"]`, `p.muted "${P.backupsHelp}"`, within('ul.section-list.backups', ...rows), `button.small "${last}"`, alert ? problem(alert) : [])),
];
const bothBackups = (P: Said) => [backupRow(P, OLD.name, '512 B'), backupRow(P, KEPT.name, '1.0 KB')];

const changedFile = (P: Said, inside: Lines, last: string, alert?: string) =>
  within('section.warning[aria-labelledby="changed-file-title"]', `h2[id="changed-file-title"] "${P.changedTitle}"`, inside, `button.small "${last}"`, alert ? problem(alert) : []);
const preview = (P: Said) => [`p "${P.preview}"`, ...changeOf(P, 'uno', 'dos'), `button.small "${P.bring}"`];

const WINDOW = 'dialog.dialog.reader[aria-labelledby="document-title"][open=""]';

interface Reader {
  version?: number;
  draft?: boolean;
  body?: string;
  news?: Lines;
}

const reader = (P: Said, { version = 3, draft = false, body = 'uno', news = [] }: Reader = {}) =>
  within(
    WINDOW,
    within(
      'div.reader-head',
      `h2[id="document-title"] "${P.readerTitle(version)}"`,
      within(`select[title="${P.goToSection}"]`, `option[value="0"] "${P.beforeFirstTitle}"`, 'option[value="1"] "Riesgos"'),
      `button.plain "${draft ? P.resumeDraft : P.edit}"`,
      `button.plain "${P.close}"`,
    ),
    within(
      `div.reader-text[role="region"][tabindex="0"][aria-label="${P.readerText}"]`,
      within('section.message-body', 'h1 "Plan"'),
      within('section.message-body', 'h2 "Riesgos"', '"\n"', `p "${body}"`),
    ),
    within('div.reader-news[role="status"]', news),
  );
const news = (P: Said, text: string) => [`span "${text}"`, `button.small "${P.see}"`];

interface Editor {
  version?: number;
  text: string;
  warning?: Lines;
  alert?: string;
  buttons: Lines;
  kept?: boolean;
}

const editor = (P: Said, { version = 3, text, warning = [], alert, buttons, kept = false }: Editor) =>
  within(
    WINDOW,
    within('div.reader-head', `h2[id="document-title"] "${P.editorTitle(version)}"`, `button.plain "${P.backToReading}"`, `button.plain "${P.close}"`),
    within(
      'div.editor',
      `label[for="document-text"] "${P.editorHelp}"`,
      `textarea.mono[id="document-text"][spellcheck="false"] "${text}"`,
      warning,
      alert ? problem(alert) : [],
      within('div.row', within('div.editor-buttons', buttons), kept ? `p.muted "${P.draftKept}"` : []),
    ),
  );
const moved = (P: Said, alert: string, before: string, after: string) => within('div.warning', `p[role="alert"] "${alert}"`, changeOf(P, before, after));
const idle = (P: Said) => [`button.primary[disabled=""] "${P.save}"`];

const versionRow = (P: Said, { version, authorName, section, reason }: DocumentVersion, open: boolean, ...below: (string | Lines)[]) =>
  within(
    'li',
    within(
      `button.version[aria-expanded="${open}"]`,
      within('span', `"${P.version(version)}"`, `span${authorName === 'Ana' ? '[style="color: #aa0000;"]' : ''} "${authorName}"`, section ? `" · ${section}"` : []),
      `span.muted "${SHOWN_WHEN} · ${reason}"`,
    ),
    ...below,
  );
const history = (P: Said, rows: Lines[], { alert, older = true }: { alert?: string; older?: boolean } = {}) =>
  within(
    'dialog.dialog.wide[aria-labelledby="history-title"][open=""]',
    within(
      'div.dialog-form',
      `h2[id="history-title"] "${P.historyTitle}"`,
      within('ul.version-list', ...rows),
      alert ? problem(alert) : [],
      within('div.row', older ? `button.secondary "${P.older}"` : [], `button.secondary "${P.close}"`),
    ),
  );

test('la pestaña del documento y sus respaldos cambian con el idioma', async (t) => {
  const speak = following(t);
  const net = network(t, written(3, { backups: [OLD, KEPT] }));
  const { container, tab: shown, button, arrive } = await stage(t);
  const removeOf = ({ name }: typeof OLD) =>
    [...container.querySelectorAll('li')].find((each) => each.querySelector('span.section-title')?.textContent === name)!.querySelector('button.small')!;
  const removal = (...chosen: (typeof OLD)[]) => `POST ${URL}/backups/delete ${JSON.stringify({ backups: chosen })}`;
  const both = (P: Said, last?: string, alert?: string) => backups(P, bothBackups(P), last, alert);
  const onlyOld = (P: Said, last: string) => backups(P, [backupRow(P, OLD.name, '512 B')], last);

  await said(speak, shown, (P) => tab(P, { below: both(P) }));
  await press(button('Respaldos (2)'));
  await said(speak, shown, (P) => tab(P, { below: both(P, P.removeAll) }));

  net.next.push(coded(409, 'backup_changed', { name: KEPT.name }));
  await press(removeOf(KEPT));
  await said(speak, shown, (P) => tab(P, { below: both(P, P.removeAll, P.backupChanged(KEPT.name)) }));
  net.next.push(coded(404, 'backup_missing', { name: OLD.name }));
  await press(removeOf(OLD));
  await said(speak, shown, (P) => tab(P, { below: both(P, P.removeAll, P.backupMissing(OLD.name)) }));
  net.asked(`GET ${URL}`, removal(KEPT), removal(OLD));

  await press(button('Borrar todos'));
  await said(speak, shown, (P) => tab(P, { below: both(P, P.confirmRemoveAll(2), P.backupMissing(OLD.name)) }));
  net.next.push(coded(409, 'backups_not_deleted', { names: OLD.name }));
  await press(button('Sí, borrar los 2'));
  await said(speak, shown, (P) => tab(P, { below: both(P, P.removeAll, P.notDeleted(OLD.name)) }));
  net.asked(removal(OLD, KEPT));

  net.next.push(coded(404, 'document_version_missing'));
  await press(button('Volver a la versión 2'));
  await said(speak, shown, (P) => tab(P, { alert: P.versionMissing, below: both(P, P.removeAll, P.notDeleted(OLD.name)) }));
  net.asked(`POST ${URL}/restore ${JSON.stringify({ version: 2, baseVersion: 3 })}`);

  net.now = written(3, { backups: [OLD] });
  await press(removeOf(KEPT));
  await said(speak, shown, (P) => tab(P, { alert: P.versionMissing, below: onlyOld(P, P.removeAll) }));
  net.asked(removal(KEPT));

  net.now = written(4, { backups: [OLD] });
  await arrive(4);
  await press(button('Borrar todos'));
  await said(speak, shown, (P) => tab(P, { version: 4, alert: P.versionMissing, below: onlyOld(P, P.confirmRemoveAll(1)) }));
  net.now = written(4);
  await press(button('Sí, borrar los 1'));
  await said(speak, shown, (P) => tab(P, { version: 4, alert: P.versionMissing }));
  net.asked(`GET ${URL}`, removal(OLD));

  net.now = written(1);
  await arrive(5);
  await said(speak, shown, (P) => tab(P, { version: 1, alert: P.versionMissing }));
  net.asked(`GET ${URL}`);
});

test('mientras carga, si no se puede leer y cuando está vacío, el documento lo dice en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t, EMPTY);
  const first = held();
  net.next.push(first.answer);
  const { tab: shown, window, button, inWindow } = await stage(t);

  await said(speak, shown, (P) => [`p.muted[role="status"] "${P.loading}"`]);
  first.release(answer(null, 500));
  await settled();
  await said(speak, shown, (P) => notLoaded(`${P.unreadable} ${P.answered}`, P.retry));

  const second = held();
  net.next.push(second.answer);
  await press(button('Volver a intentar'));
  await said(speak, shown, (P) => [`p.muted[role="status"] "${P.loading}"`]);
  second.release(() => {
    throw new TypeError('Failed to fetch');
  });
  await settled();
  await said(speak, shown, (P) => notLoaded(`${P.unreadable} ${P.noAnswer}`, P.retry));

  await act(async () => void globalThis.window.dispatchEvent(new globalThis.window.Event('focus')));
  await settled();
  await said(speak, shown, (P) => blank(P, P.write));

  await act(() => writeDraft('plan', { text: 'algo', baseContent: '', baseVersion: 0 }));
  await said(speak, shown, (P) => blank(P, P.resumeDraft));

  await press(button('Seguir con mi borrador'));
  await said(speak, window, (P) => editor(P, { version: 0, text: 'algo', buttons: [`button.primary "${P.save}"`], kept: true }));
  await press(inWindow('Volver a leer'));
  await said(speak, window, (P) =>
    within(
      WINDOW,
      within('div.reader-head', `h2[id="document-title"] "${P.readerTitle(0)}"`, `button.plain "${P.resumeDraft}"`, `button.plain "${P.close}"`),
      within(`div.reader-text[role="region"][tabindex="0"][aria-label="${P.readerText}"]`, `p.muted "${P.readerEmpty}"`),
      'div.reader-news[role="status"]',
    ),
  );
  net.asked(`GET ${URL}`, `GET ${URL}`, `GET ${URL}`);
});

test('un archivo cambiado por fuera se trae o se descarta en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const changed = (problem: Problem | null) =>
    written(3, { file: problem ? { state: 'changed', fingerprint: 'abc', content: null, problem } : { state: 'changed', fingerprint: 'abc', content: OTHER, problem: null } });
  const net = network(t, changed(null));
  const { tab: shown, button, arrive } = await stage(t);

  await said(speak, shown, (P) => tab(P, { file: changedFile(P, preview(P), P.discard) }));
  await press(button('Descartarlos'));
  await said(speak, shown, (P) => tab(P, { file: changedFile(P, preview(P), P.confirmDiscard) }));

  net.next.push(coded(409, 'document_file_changed'));
  await press(button('Traer los cambios'));
  await said(speak, shown, (P) => tab(P, { file: changedFile(P, preview(P), P.confirmDiscard, P.fileChangedAgain) }));

  net.next.push(coded(409, 'document_file_changed'));
  await press(button('Sí, perder lo que cambié en el archivo'));
  net.asked(
    `GET ${URL}`,
    `POST ${URL}/file/import ${JSON.stringify({ fingerprint: 'abc', baseVersion: 3 })}`,
    `POST ${URL}/file/discard ${JSON.stringify({ fingerprint: 'abc' })}`,
  );

  const unusable = async (version: number, problem: Problem, reason: (P: Said) => string) => {
    net.now = changed(JSON.parse(JSON.stringify(problem)));
    await arrive(version);
    await said(speak, shown, (P) => tab(P, { file: changedFile(P, [`p "${P.cannotBring(reason(P))}"`], P.confirmDiscard, P.fileChangedAgain) }));
  };
  await unusable(4, refusal(400, 'document_file_not_utf8').problem, (P) => P.notUtf8);
  await unusable(5, refusal(400, 'document_section_repeated', { title: 'b' }).problem, (P) => P.repeated('b'));
  await unusable(6, { message: 'Un motivo que llega sin código.' }, () => 'Un motivo que llega sin código.');

  net.now = written(3, { file: { state: 'outdated' } });
  await arrive(7);
  net.asked(`GET ${URL}`, `GET ${URL}`, `GET ${URL}`, `GET ${URL}`);
  await said(speak, shown, (P) => tab(P, { file: [`p.muted[role="status"] "${P.fileOutdated}"`] }));
});

test('la ventana para leer el documento cambia con el idioma', async (t) => {
  const speak = following(t);
  const net = network(t, written());
  const scrolledTo: number[] = [];
  t.mock.method(globalThis.window.Element.prototype, 'scrollIntoView', function (this: Element) {
    scrolledTo.push([...this.parentElement!.children].indexOf(this));
  });
  const { container, window, dialog, button, inWindow, arrive } = await stage(t);

  await press(button('Leer'));
  const select = dialog().querySelector('select')!;
  const text = dialog().querySelector<HTMLElement>('.reader-text')!;
  const kept = () => [dialog().querySelector('select') === select, dialog().querySelector('.reader-text') === text, select.value];
  await said(speak, window, (P) => reader(P));
  assert.deepEqual([kept(), scrolledTo], [[true, true, '0'], [0]]);

  await act(async () => {
    select.value = '1';
    select.dispatchEvent(new globalThis.window.Event('change', { bubbles: true }));
  });
  assert.deepEqual(scrolledTo, [0, 1]);
  await act(async () => void text.dispatchEvent(new globalThis.window.Event('scroll')));
  await said(speak, kept, () => [true, true, '1']);

  net.now = written(4, { content: OTHER });
  await arrive(4);
  await said(speak, window, (P) => reader(P, { news: news(P, P.newVersionBy('Ana')) }));
  net.now = written(5, { content: OTHER, last: null });
  await arrive(5);
  await said(speak, window, (P) => reader(P, { news: news(P, P.newVersion) }));

  await press(inWindow('Ver'));
  await said(speak, window, (P) => reader(P, { version: 5, body: 'dos' }));
  await press(inWindow('Cerrar'));
  assert.equal(container.querySelector('dialog'), null);

  net.now = written(6, { content: '![mapa](https://ejemplo.test/mapa.png)\n\nVer[^1].\n\n```\nnpm test\n```\n\n[^1]: Una nota.\n' });
  await arrive(6);
  await press(button('Leer'));
  const copyCode = dialog().querySelector('.code-block button')!;
  const added = () => [
    dialog().querySelector('.reader-text span.muted')!.textContent,
    dialog().querySelector('.footnotes h2')!.textContent,
    dialog().querySelector('.code-block button') === copyCode,
    copyCode.getAttribute('title'),
    copyCode.textContent,
  ];
  const told = (P: Said, copy: string) => [P.image('mapa · https://ejemplo.test/mapa.png'), P.footnotes, true, P.copyCodeTitle, copy];
  await said(speak, added, (P) => told(P, P.copyCode));

  const copied: string[] = [];
  t.mock.method(navigator.clipboard, 'writeText', async (code: string) => void copied.push(code));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await press(copyCode);
  assert.deepEqual(copied, ['npm test']);
  await said(speak, added, (P) => told(P, P.copied));
  await act(async () => t.mock.timers.tick(2000));
  await said(speak, added, (P) => told(P, P.copyCode));
  t.mock.timers.reset();
  net.asked(`GET ${URL}`, `GET ${URL}`, `GET ${URL}`, `GET ${URL}`);
});

test('el editor del documento cambia con el idioma y conserva lo que se escribió', async (t) => {
  const speak = following(t);
  const { click } = patient(t);
  const net = network(t, written());
  const { window, dialog, button, inWindow, arrive } = await stage(t);
  const mine = `${TEXT}\nmío\n`;

  await press(button('Editar'));
  const field = dialog().querySelector('textarea')!;
  await said(speak, window, (P) => editor(P, { text: TEXT, buttons: idle(P) }));

  field.focus();
  await typeInto(field, mine);
  await said(speak, window, (P) => editor(P, { text: mine, buttons: [`button.primary "${P.save}"`], kept: true }));
  assert.deepEqual([dialog().querySelector('textarea') === field, document.activeElement === field, field.value], [true, true, mine]);
  assert.deepEqual(JSON.parse(localStorage.getItem('documento:plan')!), { text: mine, baseContent: TEXT, baseVersion: 3 });

  net.now = written(4, { content: OTHER });
  await arrive(4);
  const overDraft = (P: Said, last: string, alert?: string) =>
    editor(P, { text: mine, warning: moved(P, P.movedOnOverDraft(4), 'uno', 'dos'), alert, buttons: [`button.secondary "${P.replace}"`, `button.secondary "${last}"`], kept: true });
  await said(speak, window, (P) => overDraft(P, P.discardDraft));
  await click(inWindow('Descartar mi borrador'));
  await said(speak, window, (P) => overDraft(P, P.confirmDiscardDraft));

  net.next.push(coded(409, 'document_changed', { version: 5 }));
  await click(inWindow('Reemplazar con mi texto'));
  net.asked(`GET ${URL}`, `GET ${URL}`, `PUT ${URL} ${JSON.stringify({ content: mine, baseVersion: 4 })}`, `GET ${URL}`);
  await said(speak, window, (P) => overDraft(P, P.confirmDiscardDraft, P.changed(5)));

  await click(inWindow('Sí, perder mi borrador'));
  await said(speak, window, (P) => editor(P, { version: 4, text: OTHER, alert: P.changed(5), buttons: idle(P) }));
  assert.equal(localStorage.getItem('documento:plan'), null);

  net.now = written(5);
  await arrive(5);
  await said(speak, window, (P) =>
    editor(P, { version: 4, text: OTHER, warning: moved(P, P.movedOn(5), 'dos', 'uno'), alert: P.changed(5), buttons: [`button.primary "${P.seeNewVersion}"`] }),
  );
  await click(inWindow('Ver la versión nueva'));
  await said(speak, window, (P) => editor(P, { version: 5, text: TEXT, alert: P.changed(5), buttons: idle(P) }));

  await typeInto(dialog().querySelector('textarea')!, '## A\n## a\n');
  net.next.push(coded(400, 'document_section_repeated', { title: 'a' }));
  await click(inWindow('Guardar'));
  await said(speak, window, (P) => editor(P, { version: 5, text: '## A\n## a\n', alert: P.repeated('a'), buttons: [`button.primary "${P.save}"`], kept: true }));
  net.asked(`GET ${URL}`, `PUT ${URL} ${JSON.stringify({ content: '## A\n## a\n', baseVersion: 5 })}`, `GET ${URL}`);

  await typeInto(dialog().querySelector('textarea')!, mine);
  net.now = written(6, { content: mine });
  await click(inWindow('Guardar'));
  net.asked(`PUT ${URL} ${JSON.stringify({ content: mine, baseVersion: 5 })}`);
  assert.equal(localStorage.getItem('documento:plan'), null);
  await said(speak, () => dialog().querySelector('h2')!.textContent, (P) => P.readerTitle(6));
});

test('los botones del editor no atienden un clic hasta medio segundo después de cambiar, y el idioma los cambia', async (t) => {
  const speak = following(t);
  const { pass } = patient(t);
  const net = network(t, written());
  const { window, dialog, button, inWindow, arrive } = await stage(t);
  const mine = `${TEXT}\nmío\n`;
  const shown = (P: Said, last: string) =>
    editor(P, { text: mine, warning: moved(P, P.movedOnOverDraft(5), 'uno', 'dos'), buttons: [`button.secondary "${P.replace}"`, `button.secondary "${last}"`], kept: true });

  await press(button('Editar'));
  await typeInto(dialog().querySelector('textarea')!, mine);
  net.now = written(4, { content: OTHER });
  await arrive(4);
  pass(600);
  net.now = written(5, { content: OTHER });
  await arrive(5);
  await press(inWindow('Reemplazar con mi texto'));
  net.asked(`GET ${URL}`, `GET ${URL}`, `GET ${URL}`);

  pass(499);
  await press(inWindow('Reemplazar con mi texto'));
  await press(inWindow('Descartar mi borrador'));
  assert.deepEqual(window(), shown(es, es.discardDraft));
  pass(1);
  await press(inWindow('Descartar mi borrador'));
  assert.deepEqual(window(), shown(es, es.confirmDiscardDraft));

  pass(500);
  await speak('en');
  await settled();
  await press(inWindow('Replace with my text'));
  await press(inWindow('Yes, lose my draft'));
  assert.deepEqual(window(), shown(en, en.confirmDiscardDraft));
  net.asked();

  pass(500);
  net.next.push(answer(written(6, { content: mine })));
  await press(inWindow('Replace with my text'));
  net.asked(`PUT ${URL} ${JSON.stringify({ content: mine, baseVersion: 5 })}`);
  assert.equal(dialog().querySelector('h2')!.textContent, en.readerTitle(6));
});

test('en una sala archivada el documento y su historial se leen, sin nada que los cambie; al restaurarla vuelve todo, también el borrador', async (t) => {
  const net = network(t, written(3, { file: { state: 'changed', fingerprint: 'f', content: TEXT, problem: null }, backups: [OLD] }));
  writeDraft('plan', { text: 'Mi borrador', baseContent: TEXT, baseVersion: 3 });
  const { container, dialog, button, arrive } = await stage(t, { ...room(), archived: true });
  const labels = (inWindow: boolean) =>
    [...container.querySelectorAll('button:not(.version)')].filter((each) => (each.closest('dialog') !== null) === inWindow).map((each) => each.textContent);
  const reading = [es.read, es.beforeFirstTitle, 'Riesgos', es.history, es.copyFilePath];
  assert.deepEqual(labels(false), reading);

  net.next.push(answer({ versions: [{ version: 2, ...BY_ADA }], hasMore: false }), answer({ content: 'dos\n', previousContent: 'uno\n' }));
  await press(button(es.history));
  await press(dialog().querySelector('.version')!);
  assert.deepEqual([labels(true), dialog().querySelectorAll('.diff').length], [[es.close], 1]);
  await arrive(3);
  assert.deepEqual(labels(true), [es.backTo(2), es.close]);
  await press([...dialog().querySelectorAll('button')].at(-1)!);
  assert.deepEqual(labels(false), [
    es.read, es.resumeDraft, es.bring, es.discard, es.beforeFirstTitle, 'Riesgos', es.backTo(2), es.history, es.copyFilePath, es.backups(1),
  ]);

  await press(button(es.read));
  assert.deepEqual(labels(true), [es.resumeDraft, es.close]);
});

test('el historial del documento cambia con el idioma', async (t) => {
  const speak = following(t);
  const net = network(t, written());
  const { container, button } = await stage(t);
  const third: DocumentVersion = { version: 3, ...BY_ANA };
  const second: DocumentVersion = { version: 2, ...BY_ADA };
  const first: DocumentVersion = { version: 1, ...BY_ADA };
  const window = () => outline(container.querySelector('dialog')!);
  const row = (version: number) => container.querySelectorAll('dialog .version')[3 - version]!;
  const compared = (P: Said) => difference(P, 'div.removed "− uno"', 'div.added "+ dos"');

  net.next.push(answer({ versions: [third, second], hasMore: true }));
  await press(button('Historial'));
  net.asked(`GET ${URL}`, `GET ${URL}/versions`);
  await said(speak, window, (P) => history(P, [versionRow(P, third, false), versionRow(P, second, false)]));

  net.next.push(answer({ content: 'dos\n', previousContent: 'uno\n' }));
  await press(row(2));
  net.asked(`GET ${URL}/versions/2`);
  const chosen = (P: Said) => [versionRow(P, third, false), versionRow(P, second, true, compared(P), `button.small "${P.backTo(2)}"`)];
  await said(speak, window, (P) => history(P, chosen(P)));

  net.next.push(coded(404, 'document_version_missing'));
  await press([...container.querySelectorAll('dialog button')].find((each) => each.textContent === 'Volver a la versión 2')!);
  net.asked(`POST ${URL}/restore ${JSON.stringify({ version: 2, baseVersion: 3 })}`);
  await said(speak, window, (P) => history(P, chosen(P), { alert: P.versionMissing }));

  net.next.push(answer({ content: 'dos\n', previousContent: 'uno\n' }));
  await press(row(3));
  net.next.push(answer({ versions: [first], hasMore: false }));
  await press([...container.querySelectorAll('dialog button')].find((each) => each.textContent === 'Ver anteriores')!);
  net.asked(`GET ${URL}/versions/3`, `GET ${URL}/versions?before=2`);
  await said(speak, window, (P) => history(P, [versionRow(P, third, true, compared(P)), versionRow(P, second, false), versionRow(P, first, false)], { older: false }));
});
