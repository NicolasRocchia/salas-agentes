import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { ChangeKind, PendingChange, PendingChanges, Room, Run } from '../../src/shared/types.ts';
import { following, mount, notLoaded, outline, settled, typeInto, web } from './mount.ts';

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
  unreadable: 'No se pudieron leer los cambios. No anda.',
  retry: 'Volver a intentar',
  conflict: (reason: string) => `Conflicto: ${reason}`,
  none: 'No hay cambios pendientes.',
  noneAskEditor: (name: string) => `No hay cambios pendientes. Pedile a ${name} que modifique algo del repo.`,
  unapplied: (count: number) => `${count} ${count === 1 ? 'archivo' : 'archivos'} sin aplicar. Tu carpeta sigue igual.`,
  proposed: (name: string) => `${name} propuso un mensaje para commitearlos.`,
  notReady: (name: string) => `${name} avisa que todavía no está listo.`,
  notReadyAll: (name: string) => `${name} avisa que todavía no están listos.`,
  kinds: { created: 'Nuevo', modified: 'Modificado', deleted: 'Borrado' } as Record<ChangeKind, string>,
  and: (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${/^h?i/i.test(names.at(-1)!) ? 'e' : 'y'} ${names.at(-1)}`),
  tabSensitive: 'Otras herramientas lo ejecutan u obedecen: revisalo bien',
  open: 'Revisar y aplicar',
  titleWithFiles: (count: number) => `Cambios en ${count} ${count === 1 ? 'archivo' : 'archivos'}`,
  search: 'Buscar un archivo',
  searchHelp: 'Ctrl+F. Enter pasa al siguiente y Mayús+Enter, al anterior.',
  place: (place: number, total: number) => `${place} de ${total}`,
  noFiles: 'Ningún archivo',
  next: (path: string) => `Siguiente: ${path}`,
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
  branchChanged: 'No se aplicó ni se commiteó nada: la rama cambió desde que revisaste. Revisá los cambios de nuevo.',
  undone: 'No se pudieron aplicar los cambios, así que los deshice. Si tenés alguno de esos archivos abierto en otro programa, cerralo y probá de nuevo.',
  conflictsIn: (files: [path: string, reason: string][]) => `No se aplicó nada. Hay archivos con conflictos: ${files.map((each) => each.join(': ')).join('; ')}.`,
  foot: {
    apply: 'Aplicar a mi carpeta',
    openCommit: 'Aplicar y commitear…',
    commit: 'Aplicar y commitear',
    discardAll: 'Descartar todo',
    confirmDiscard: (count: number) => `¿Descartar los cambios de ${count} ${count === 1 ? 'archivo' : 'archivos'}? No se puede deshacer.`,
    discard: (count: number) => `Descartar ${count} ${count === 1 ? 'archivo' : 'archivos'}`,
    back: 'Volver',
    message: 'Mensaje de commit',
    messageBy: (name: string) => `Mensaje de commit que propuso ${name}`,
    messageByBefore: (name: string) => `Mensaje de commit que propuso ${name} antes del último cambio: revisalo`,
    later: (name: string, message: string) => `${name} propuso otro mensaje: “${message}”.`,
    useLater: 'Usar ese',
    backToMine: 'Volver a mi mensaje',
    deletes: (count: number) => `Borra ${count} ${count === 1 ? 'archivo' : 'archivos'} de tu carpeta`,
    writes: (count: number) => `Escribe ${count} ${count === 1 ? 'archivo' : 'archivos'} en tu carpeta`,
    writesAndDeletes: (count: number, deleted: number) => `Escribe ${count} ${count === 1 ? 'archivo' : 'archivos'} y borra ${deleted} en tu carpeta`,
    applies: (effect: string) => `${effect}, sin commitear. Si un programa vigila la carpeta, ejecuta el código nuevo enseguida.`,
    appliesAndTells: (effect: string, name: string) => `${effect}, sin commitear, y le avisa a ${name}. Si un programa vigila la carpeta, ejecuta el código nuevo enseguida.`,
    commits: (effect: string) =>
      `${effect} y suma un commit con eso en tu rama actual, con tu usuario de Git y sin push. Corren los hooks del repo, que pueden ejecutar código de estos mismos cambios, y la app no responde hasta que terminan. Si el commit falla, los cambios quedan aplicados y el motivo aparece en el chat.`,
    noCommitBlind: 'Con una ronda a ciegas abierta no se commitea.',
    noCommitGit: 'No pude leer el repo con Git, así que desde acá no se puede commitear.',
    archived: 'Esta sala está archivada. Para aplicar o descartar estos cambios, restaurala.',
    turn: (name: string) => `${name} está en su turno. Vas a poder aplicar cuando termine.`,
    turnOfSomeone: 'Un agente está en su turno. Vas a poder aplicar cuando termine.',
    gone: 'Estos cambios ya se aplicaron o se descartaron.',
    modified: 'Los cambios se modificaron mientras los revisabas.',
    repoChanged: 'Tu repo cambió mientras revisabas.',
    seeNew: (summary: string) => `Ver los nuevos (${summary})`,
    changed: (count: number) => `${count} ${count === 1 ? 'cambió' : 'cambiaron'}`,
    added: (count: number) => `${count} ${count === 1 ? 'se sumó' : 'se sumaron'}`,
    removed: (count: number) => `${count} ${count === 1 ? 'ya no está' : 'ya no están'}`,
    refresh: 'Actualizar',
    conflicts: (count: number): [before: string, after: string] =>
      count === 1
        ? ['Hay un conflicto en ', '. Para aplicar el resto, descartalo y pedile al agente que lo rehaga sobre tu versión.']
        : [`Hay conflictos en ${count} archivos. El primero es `, '. Para aplicar el resto, descartalos y pedile al agente que los rehaga sobre tu versión.'],
  },
};

type Said = typeof es;

const en: Said = {
  title: 'Changes',
  loading: 'Loading…',
  unreadable: "Couldn't read the changes. No anda.",
  retry: 'Try again',
  conflict: (reason) => `Conflict: ${reason}`,
  none: 'There are no pending changes.',
  noneAskEditor: (name) => `There are no pending changes. Ask ${name} to change something in the repo.`,
  unapplied: (count) => `${count} ${count === 1 ? 'file' : 'files'} with unapplied changes. Your folder is unchanged.`,
  proposed: (name) => `${name} proposed a commit message for these changes.`,
  notReady: (name) => `${name} says it isn't ready yet.`,
  notReadyAll: (name) => `${name} says they aren't ready yet.`,
  kinds: { created: 'New', modified: 'Modified', deleted: 'Deleted' },
  and: (names) => (names.length < 2 ? names.join('') : names.length === 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`),
  tabSensitive: 'Other tools run this file or follow its instructions: review it carefully',
  open: 'Review and apply',
  titleWithFiles: (count) => `Changes in ${count} ${count === 1 ? 'file' : 'files'}`,
  search: 'Find a file',
  searchHelp: 'Ctrl+F. Enter goes to the next one and Shift+Enter to the previous one.',
  place: (place, total) => `${place} of ${total}`,
  noFiles: 'No matches',
  next: (path) => `Next: ${path}`,
  close: 'Close',
  backToRun: 'Back to the command',
  seeNewRun: 'See the new command',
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
  ask: 'Ask for a fix',
  askOf: (path) => `Ask for a fix in ${path}`,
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
  branchChanged: 'Nothing was applied or committed: the branch changed since your review. Check the changes again.',
  undone: "The changes couldn't be applied, so Salas undid them. If you have any of those files open in another program, close it and try again.",
  conflictsIn: (files) =>
    `Nothing was applied. ${files.length === 1 ? 'One file has a conflict' : 'Some files have conflicts'}: ${files.map((each) => each.join(': ')).join('; ')}.`,
  foot: {
    apply: 'Apply to my folder',
    openCommit: 'Apply and commit…',
    commit: 'Apply and commit',
    discardAll: 'Discard all',
    confirmDiscard: (count) => `Discard the changes to ${count} ${count === 1 ? 'file' : 'files'}? This can't be undone.`,
    discard: (count) => `Discard ${count} ${count === 1 ? 'file' : 'files'}`,
    back: 'Go back',
    message: 'Commit message',
    messageBy: (name) => `Commit message proposed by ${name}`,
    messageByBefore: (name) => `Commit message proposed by ${name} before the latest change: review it`,
    later: (name, message) => `${name} proposed another message: “${message}”.`,
    useLater: 'Use that one',
    backToMine: 'Back to my message',
    deletes: (count) => `Deletes ${count} ${count === 1 ? 'file' : 'files'} from your folder`,
    writes: (count) => `Writes ${count} ${count === 1 ? 'file' : 'files'} to your folder`,
    writesAndDeletes: (count, deleted) => `Writes ${count} ${count === 1 ? 'file' : 'files'} to your folder and deletes ${deleted}`,
    applies: (effect) => `${effect}, without committing. If a program is watching the folder, it runs the new code right away.`,
    appliesAndTells: (effect, name) => `${effect}, without committing, and lets ${name} know. If a program is watching the folder, it runs the new code right away.`,
    commits: (effect) =>
      `${effect}, then commits the changes on your current branch using your Git identity, without pushing. The repo's hooks run, which can execute code from these same changes, and the app doesn't respond until they finish. If the commit fails, the changes stay applied and the reason shows up in the conversation.`,
    noCommitBlind: "You can't commit while a blind round is open.",
    noCommitGit: "Salas couldn't read the repo with Git, so you can't commit from here.",
    turn: (name) => `${name}'s turn is in progress. You'll be able to apply when it finishes.`,
    archived: 'This room is archived. To apply or discard these changes, restore it.',
    turnOfSomeone: "An agent's turn is in progress. You'll be able to apply when it finishes.",
    gone: 'These changes were already applied or discarded.',
    modified: 'The changes were updated while you were reviewing them.',
    repoChanged: 'Your repo changed while you were reviewing.',
    seeNew: (summary) => `See the updated changes (${summary})`,
    changed: (count) => `${count} changed`,
    added: (count) => `${count} added`,
    removed: (count) => `${count} no longer pending`,
    refresh: 'Refresh',
    conflicts: (count) =>
      count === 1
        ? ['There is a conflict in ', '. To apply the rest, discard the changes to that file and ask the agent to redo them on top of your version.']
        : [`There are conflicts in ${count} files. The first one is `, '. To apply the rest, discard the changes to those files and ask the agent to redo them on top of your version.'],
  },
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

const nextFrame = () => act(() => new Promise<void>((resolve) => void requestAnimationFrame(() => resolve())));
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
    retry: () => container.querySelector('.failed button')!,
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
  ...within('div', ...about.map((text) => `p.muted "${text}"`)),
  ...(rows.length > 0 ? [...within('ul.section-list', ...rows), `button.primary "${P.open}"`] : []),
];

test('la pestaña «Cambios» dice lo que hay pendiente en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t, view([]));
  const first = held();
  net.next.push(first.answer);
  const { shown, arrive, open, retry, reviews } = await tabStage(t, room({ editor: null }));
  await said(speak, shown, (P) => [`p.muted[role="status"] "${P.loading}"`]);
  first.release(answer({ message: 'No anda.' }, 500));
  await settled();
  await said(speak, shown, (P) => notLoaded(P.unreadable, P.retry));
  net.asked(`GET ${URL}`);

  await press(retry());
  net.asked(`GET ${URL}`);
  await said(speak, shown, (P) => tab(P, [P.none]));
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

  const changesMark = { state: 'preparing' as const, by: 'Ana', note: 'Falta una revisión', at: new Date().toISOString() };
  net.now = view([REST]);
  await arrive(room({ repoVersion: 6, pendingChanges: 1, changesMark }));
  await said(speak, shown, (P) => [
    ...within('div', `p.muted "${P.unapplied(1)}"`, within('p.changes-mark', 'bdi "Falta una revisión"', `span.muted "${P.notReady('Ana')}"`)),
    ...tab(P, [], [tabRow(P, REST)]).slice(1),
  ]);
});

async function reviewStage(t: TestContext, first: Room, fromRun: string | null = null) {
  let set!: (next: Room) => void;
  let reveal!: (next: boolean) => void;
  let finished = 0;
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
      startsInCommit: false,
      onAsk: (name: string, path: string) => void asked.push(`${name} ${path}`),
      onClose: () => {},
      onDone: () => void finished++,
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
    index: () => outline(one('.review-index')),
    files: () => [...one('.review-files').children].flatMap((each) => outline(each)),
    rowOf: (path: string) => one(`.review-row[title="${path}"]`),
    title: () => one('.review-file h3'),
    foot: () => outline(one('footer.review-foot')),
    done: () => finished,
    actionsOf: (path: string) => [...fileOf(path).querySelectorAll('.review-file-actions > *')].flatMap((each) => outline(each)),
    alert: () => container.querySelector('footer p.error')?.textContent ?? null,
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

const head = (P: Said, total: number, close = P.close) =>
  within(
    'header.review-head',
    within('div', `h2[id="review-title"][tabindex="-1"] "${total > 0 ? P.titleWithFiles(total) : P.title}"`, `div.review-repo[title="${REPO}"] "${REPO}"`),
    `button.plain "${close}"`,
  );

const numbered = (...rows: [kind: 'removed' | 'added', number: string, text: string][]) =>
  within(
    'div.diff.numbered',
    ...rows.map(([kind, number, text]) =>
      within(`div.${kind}`, `span.line-number[aria-hidden="true"]${number && ` "${number}"`}`, `span.line-sign "${kind === 'added' ? '+' : '−'}"`, `span "${text}"`),
    ),
  );
const A_TO_B = numbered(['removed', '', 'a'], ['added', '1', 'b']);

interface Row {
  current?: boolean;
  danger?: boolean;
  notes?: string;
}

function row({ path, before, after }: PendingChange, { current = false, danger = false, notes }: Row = {}): Lines {
  const start = path.lastIndexOf('/') + 1;
  const lines = (text: string) => (text === '' ? 0 : text.split('\n').length - 1);
  return within(
    'li',
    within(
      `button.review-row[title="${path}"]${current ? '[aria-current="true"]' : ''}`,
      within('span.review-path', within('span', `bdi[dir="ltr"]${start ? ` "${path.slice(0, start)}"` : ''}`), `span "${path.slice(start)}"`),
      within('span.review-count', `span "+${lines(after)}"`, '" "', `span "−${lines(before)}"`),
      ...(notes ? [`span.review-notes.${danger ? 'danger' : 'sensitive'} "${notes}"`] : []),
    ),
  );
}
const group = (P: Said, key: keyof Said['groups'] | null, ...rows: Lines[]) =>
  within('div.review-group', ...(key ? [`h3 "${P.groups[key]} (${rows.length})"`] : []), within('ul', ...rows));
const searching = (P: Said, place = '') =>
  within(
    'form.file-search[role="search"]',
    `input[title="${P.searchHelp}"][aria-label="${P.search}"][placeholder="${P.search}"][value=""]`,
    `span.muted.search-count[role="status"]${place && ` "${place}"`}`,
  );
const index = (P: Said, ...below: (string | Lines)[]) => within(`nav.review-index[aria-label="${P.files}"]`, searching(P), ...below);

interface Opened {
  more?: Lines;
  body?: Lines;
  acts?: Lines;
  next?: string;
}
const opened = (P: Said, each: PendingChange, { more = [], body = A_TO_B, acts = actions(P, each.path), next }: Opened = {}): Lines =>
  within(
    `section.review-file[aria-label="${each.path}"]`,
    within('div.review-file-head', `h3.mono[tabindex="-1"][title="${each.path}"] "${each.path}"`, within('div.review-file-actions', acts)),
    within('div.review-detail', changeOf(P, each), more),
    body,
    ...(next ? [within('p.review-next', `button.secondary[title="${next}"] "${P.next(next)}"`)] : []),
  );

const actions = (P: Said, path: string, { ask = true, blocked = false } = {}): Lines => [
  ...(ask ? [`button.plain[aria-label="${P.askOf(path)}"] "${P.ask}"`] : []),
  `button.plain.danger[aria-label="${P.discardOf(path)}"]${blocked ? '[disabled=""]' : ''} "${P.discard}"`,
];
const confirming = (P: Said, path: string): Lines => [`button.plain.danger[aria-label="${P.confirmDiscardOf(path)}"] "${P.confirmDiscard}"`, `button.plain "${P.keep}"`];
const changeOf = (P: Said, { kind, authors, reason }: PendingChange) => `p "${P.change[kind](P.and(authors), reason)}"`;
const kept = (P: Said, open: boolean, ...lines: string[]) =>
  within(
    `details${open ? '[open=""]' : ''}`,
    `summary.sensitive "${P.committed}"`,
    within(`div.diff[role="region"][tabindex="0"][aria-label="${P.difference}"]`, ...lines),
  );

test('la revisión nombra sus grupos, sus archivos y lo que hay que mirar en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t, view(FILES));
  const first = held();
  net.next.push(first.answer);
  const { one, fileOf, head: shownHead, index: shownList, region, files, rowOf, title, arrive } = await reviewStage(t, room());
  const waiting = () => [shownHead(), outline(one('.review-detail'))];
  await said(speak, waiting, (P) => [head(P, 0), [`p.review-detail[role="status"] "${P.loading}"`]]);
  first.release(answer({ message: 'No anda.' }, 500));
  await settled();
  await said(speak, waiting, (P) => [head(P, 0), within('div.review-detail', notLoaded(P.unreadable, P.retry))]);
  net.asked(`GET ${URL}`);

  await press(one('.failed button'));
  net.asked(`GET ${URL}`);
  await arrive(room({ repoVersion: 2 }));
  net.asked(`GET ${URL}`);
  await said(speak, region, () => `div.review-files[role="region"][tabindex="0"][aria-label="choque.ts"]`, () => [one('.review-files')]);
  const shownIndex = (P: Said, current: string) => {
    const at = (each: PendingChange, more: Row = {}) => row(each, { ...more, current: each.path === current });
    return index(
      P,
      group(P, 'look', at(CLASH, { notes: P.notes.conflict, danger: true }), at(GONE, { notes: P.notes.deleted }), at(TOOLS, { notes: P.notes.sensitive }), at(MINE, { notes: P.notes.committed })),
      group(P, 'rest', at(REST), at(BLANK)),
    );
  };
  const all = () => [shownHead(), shownList(), files()];
  one('.review-files').scrollTop = 40;
  await said(
    speak,
    all,
    (P) => [head(P, 6), shownIndex(P, 'choque.ts'), opened(P, CLASH, { more: [`p.error "${P.conflict(P.changed)}"`], next: 'viejo.ts' })],
    () => [one('h2'), fileOf('choque.ts'), rowOf('vacio.ts'), one('.review-files').scrollTop],
  );

  const pages: [PendingChange, (P: Said) => Opened][] = [
    [GONE, () => ({ body: numbered(['removed', '', 'x']), next: 'package.json' })],
    [TOOLS, (P) => ({ more: [`p.sensitive "${P.sensitive}"`], next: 'mio.ts' })],
    [MINE, (P) => ({ more: kept(P, false, 'div.removed "− antes"', 'div.added "+ b"'), next: 'src/web/resto.ts' })],
    [REST, () => ({ next: 'vacio.ts' })],
    [BLANK, (P) => ({ body: [`p.review-detail "${P.empty}"`] })],
  ];
  for (const [each, expected] of pages) {
    await press(one('.review-next button'));
    await nextFrame();
    assert.ok(document.activeElement === title());
    await said(speak, all, (P) => [head(P, 6), shownIndex(P, each.path), opened(P, each, expected(P))], () => [title()]);
  }

  await press(rowOf('mio.ts'));
  const details = () => one('details') as HTMLDetailsElement;
  details().open = true;
  await said(speak, () => outline(details()), (P) => kept(P, true, 'div.removed "− antes"', 'div.added "+ b"'), () => [details(), details().open]);
  net.asked();
});

test('lo que se sumó, lo que cambió y lo que ya no está se dicen en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t, view(FILES));
  const { one, files, head: shownHead, index: shownList, rowOf, arrive } = await reviewStage(t, room());
  const all = () => [shownHead(), shownList(), files()];
  const refresh = () => press(one('footer p[role="status"] button'));
  const fresh = file('nuevo.ts', { kind: 'created', before: '', after: 'n\n' });
  const every = file('todo.ts', { kind: 'deleted', before: 'x\n', after: '', sensitive: true, committed: 'antes\n', conflict: refusal(409, 'conflict_read_only').problem });
  const moved = { ...REST, after: 'c\n' };
  const gone = ['mio.ts', 'package.json', 'vacio.ts', 'viejo.ts'];
  const lost = (P: Said) => `p.muted[title="${gone.join('\n')}"] "${P.removed(gone.slice(0, 3), 1)}"`;
  const everyNotes = (P: Said) => [P.added, P.notes.conflict, P.notes.deleted, P.notes.sensitive, P.notes.committed].join(' · ');

  net.now = view([CLASH, fresh, moved, every], 't2');
  await arrive(room({ repoVersion: 2 }));
  one('.review-files').scrollTop = 40;
  await refresh();
  await nextFrame();
  assert.ok(document.activeElement === rowOf('nuevo.ts'));
  assert.equal(one('.review-files').scrollTop, 0);
  const list = (P: Said, current: string) => {
    const at = (each: PendingChange, more: Row = {}) => row(each, { ...more, current: each.path === current });
    return index(
      P,
      lost(P),
      group(P, 'fresh', at(fresh, { notes: P.added }), at(moved), at(every, { notes: everyNotes(P), danger: true })),
      group(P, 'look', at(CLASH, { notes: P.notes.conflict, danger: true })),
    );
  };
  await said(speak, all, (P) => [
    head(P, 4),
    list(P, 'nuevo.ts'),
    opened(P, fresh, { more: [`p "${P.addedSince}"`], body: numbered(['added', '1', 'n']), next: 'src/web/resto.ts' }),
  ]);
  await press(rowOf('todo.ts'));
  await said(speak, all, (P) => [
    head(P, 4),
    list(P, 'todo.ts'),
    opened(P, every, {
      more: [`p "${P.addedSince}"`, `p.error "${P.conflict(P.readOnly)}"`, `p.sensitive "${P.sensitive}"`, ...kept(P, false, 'div.removed "− antes"')],
      body: numbered(['removed', '', 'x']),
      next: 'choque.ts',
    }),
  ]);

  net.now = view([CLASH, fresh, moved], 't3');
  await arrive(room({ repoVersion: 3 }));
  await refresh();
  await nextFrame();
  assert.ok(document.activeElement === rowOf('choque.ts'));
  await said(speak, all, (P) => [
    head(P, 3),
    index(P, `p.muted[title="todo.ts"] "${P.removed(['todo.ts'])}"`, group(P, 'look', row(CLASH, { current: true, notes: P.notes.conflict, danger: true })), group(P, 'rest', row(fresh), row(moved))),
    opened(P, CLASH, { more: [`p.error "${P.conflict(P.changed)}"`], next: 'nuevo.ts' }),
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

  await said(speak, files, (P) => opened(P, a, { next: 'src/b.ts' }));
  await click(action('a.ts', 0));
  assert.deepEqual(asked, ['Ana a.ts']);

  await click(action('a.ts', 1));
  await said(
    speak,
    () => [actionsOf('a.ts'), focused()?.textContent, alert()],
    (P) => [confirming(P, 'a.ts'), P.keep, null],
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
  await said(speak, () => [shownHead(), files(), alert()], (P) => [head(P, 1), opened(P, b), null], () => [one('h2'), fileOf('src/b.ts')]);
});

test('buscar un archivo lo abre, y Enter, Mayús+Enter y Escape hacen lo que dice el campo', async (t) => {
  const speak = following(t);
  network(t, view(FILES));
  const { container, one, rowOf, title, show } = await reviewStage(t, room());
  const field = () => container.querySelector<HTMLInputElement>('.file-search input')!;
  const key = (target: EventTarget, init: object) => act(() => void target.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }) as unknown as Event));
  const ctrlF = () => key(window as unknown as EventTarget, { key: 'f', ctrlKey: true });
  const at = async (path: string, place: number, total: number) => {
    await said(speak, () => [title().textContent, one('.search-count').textContent], (P) => [path, total ? P.place(place, total) : P.noFiles], () => [field(), field().value, document.activeElement]);
  };

  await ctrlF();
  assert.ok(document.activeElement === field());
  // En el orden en que se ven, que no es el alfabético.
  await typeInto(field(), 'O.ts');
  await at('viejo.ts', 1, 4);
  await key(field(), { key: 'Enter' });
  await at('mio.ts', 2, 4);
  await key(field(), { key: 'Enter', shiftKey: true });
  await key(field(), { key: 'Enter', shiftKey: true });
  await at('vacio.ts', 4, 4);
  await key(field(), { key: 'Enter' });
  await at('viejo.ts', 1, 4);

  await typeInto(field(), 'resto');
  await at('src/web/resto.ts', 1, 1);
  await typeInto(field(), 'o.ts');
  await at('src/web/resto.ts', 3, 4);
  await typeInto(field(), 'nada');
  await at('src/web/resto.ts', 0, 0);
  await key(field(), { key: 'Enter' });
  assert.equal(title().textContent, 'src/web/resto.ts');

  await typeInto(field(), 'mio');
  await key(field(), { key: 'Escape' });
  assert.deepEqual([field().value, title().textContent, one('.search-count').textContent], ['', 'mio.ts', '']);
  assert.ok(document.activeElement === rowOf('mio.ts'));

  await show(false);
  await ctrlF();
  assert.ok(document.activeElement !== field());
});

test('la revisión escondida cambia de idioma sin perder el archivo a la vista, la posición ni lo que se estaba confirmando', async (t) => {
  const speak = following(t);
  const { pass, click } = patient(t);
  const a = file('a.ts');
  const b = file('src/b.ts');
  const net = network(t, view([a, b]));
  const { one, files, title, action, alert, show } = await reviewStage(t, room());
  await click(action('a.ts', 1));
  one('.review-files').scrollTop = 40;
  const held = () => [title(), action('a.ts', 0), action('a.ts', 1), one('.review-files').scrollTop];
  const before = held();
  const same = () => held().every((each, index) => each === before[index]);
  const shown = (P: Said) => opened(P, a, { acts: confirming(P, 'a.ts'), next: 'src/b.ts' });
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
  await said(speak, shownHead, (P) => head(P, 1, P.backToRun), () => [close()]);
  await arrive(room({ run: pendingRun('dos') }));
  await said(speak, shownHead, (P) => head(P, 1, P.seeNewRun), () => [close()]);
  await arrive(room());
  await said(speak, shownHead, (P) => head(P, 1), () => [close()]);
});

const BUTTONS = 'div.review-buttons';
const off = (ready: boolean) => (ready ? '' : '[disabled=""]');
const footOf = (...below: (string | Lines)[]) => within('footer.review-foot', ...below);
const tells = (text: string, muted = true) => `p${muted ? '.muted' : ''}[role="status"] "${text}"`;
const stops = (...parts: (string | Lines)[]) => within('p[role="status"]', ...parts);
const warns = (text: string) => `p.error[role="alert"] "${text}"`;
const choices = (P: Said, { apply = true, discard = true } = {}) =>
  within(
    BUTTONS,
    `button.primary.approve${off(apply)} "${P.foot.apply}"`,
    `button.secondary[data-opens="commit"] "${P.foot.openCommit}"`,
    `button.plain.danger[data-opens="discard"]${off(discard)} "${P.foot.discardAll}"`,
  );
const committing = (P: Said, ready = true) => within(BUTTONS, `button.primary.approve${off(ready)} "${P.foot.commit}"`, `button.secondary "${P.foot.back}"`);
const discarding = (P: Said, count: number, ready = true) =>
  within(BUTTONS, `button.secondary.danger${off(ready)} "${P.foot.discard(count)}"`, `button.secondary "${P.foot.back}"`);
const messageField = (label: string, text = '', busy = false) => [
  `label[for="commit-message"] "${label}"`,
  `textarea.mono[id="commit-message"][rows="2"][maxlength="2000"]${busy ? '[readonly=""]' : ''}${text && ` "${text}"`}`,
];
const asking = (P: Said, count: number, ...more: string[]) => stops(`strong "${P.foot.confirmDiscard(count)} "`, ...more.map((text) => `"${text}"`));
const offering = (text: string, button: string) => stops(`"${text} "`, `button.small "${button}"`);

test('el pie dice qué va a pasar al aplicar, al commitear y al descartar en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const { pass, click } = patient(t);
  const net = network(t, view([file('a.ts'), GONE]));
  const { one, foot, arrive, done } = await reviewStage(t, room());
  const button = (at: number) => one(`.review-buttons button:nth-of-type(${at})`);
  const field = () => one('#commit-message') as HTMLTextAreaElement;
  const focused = () => document.activeElement;
  const effect = (P: Said) => P.foot.writesAndDeletes(1, 1);
  const acting = (P: Said, ...more: string[]) => footOf(tells(P.foot.appliesAndTells(effect(P), 'Ana')), ...more, choices(P));
  net.asked(`GET ${URL}`);

  await said(speak, foot, acting, () => [button(1), button(2), button(3)]);
  for (const quiet of [room({ paused: true }), room({ editor: null })]) {
    await arrive(quiet);
    await said(speak, foot, (P) => footOf(tells(P.foot.applies(effect(P))), choices(P)));
  }
  const changesMark = { state: 'preparing' as const, by: 'Ana', note: 'Falta una revisión', at: new Date().toISOString() };
  await arrive(room({ pendingChanges: 2, changesMark }));
  await said(speak, foot, (P) => footOf(within('p.changes-mark', 'bdi "Falta una revisión"', `span.muted "${P.notReadyAll('Ana')}"`), tells(P.foot.appliesAndTells(effect(P), 'Ana')), choices(P)));
  await arrive(room());

  await click(button(2));
  assert.ok(focused() === field());
  await said(speak, foot, (P) => footOf(messageField(P.foot.message), tells(P.foot.commits(effect(P))), committing(P, false)), () => [field(), button(1), button(2), focused()]);
  await typeInto(field(), 'fix: algo');
  field().setSelectionRange(2, 5);
  const written = (P: Said, ...more: string[]) => footOf(messageField(P.foot.message, 'fix: algo'), tells(P.foot.commits(effect(P))), ...more, committing(P));
  await said(speak, () => [foot(), field().value, field().selectionStart, field().selectionEnd], (P) => [written(P), 'fix: algo', 2, 5], () => [field(), focused()]);

  // Con la espera ya vencida, lo único que frena estos clics es el cambio de idioma.
  const commit = `POST ${URL}/commit ${JSON.stringify({ token: 't1', message: 'fix: algo', head: 'h1' })}`;
  await settled();
  pass(600);
  await speak('en');
  await settled();
  await press(button(1));
  pass(499);
  await press(button(1));
  net.asked();
  pass(1);
  net.next.push(coded(409, 'commit_branch_changed'));
  await press(button(1));
  net.asked(commit);
  assert.deepEqual(foot(), written(en, warns(en.branchChanged)));
  await speak('es');
  assert.deepEqual(foot(), written(es, warns(es.branchChanged)));

  // Un clic que empezó antes del cambio no cuenta, por más que se suelte después de la espera. Con la barra espaciadora, tampoco.
  const starts = [new window.Event('pointerdown', { bubbles: true }), new window.KeyboardEvent('keydown', { key: ' ', bubbles: true })];
  for (const [index, start] of starts.entries()) {
    await settled();
    pass(600);
    await act(async () => void button(1).dispatchEvent(start));
    pass(1);
    await speak(index === 0 ? 'en' : 'es');
    await settled();
    pass(600);
    await press(button(1));
    net.asked();
  }

  const waiting = held();
  net.next.push(waiting.answer);
  await click(button(1));
  net.asked(commit);
  const busy = (P: Said) => footOf(messageField(P.foot.message, 'fix: algo', true), tells(P.foot.commits(effect(P))), committing(P, false));
  assert.deepEqual(foot(), busy(es));
  await speak('en');
  assert.deepEqual(foot(), busy(en));
  waiting.release(coded(409, 'apply_undone'));
  await settled();
  assert.deepEqual(foot(), written(en, warns(en.undone)));
  await speak('es');
  assert.deepEqual(foot(), written(es, warns(es.undone)));

  await click(button(2));
  assert.ok(focused() === one('[data-opens="commit"]'));
  await said(speak, foot, (P) => acting(P, warns(P.undone)));

  await click(button(3));
  assert.ok(focused() === button(2));
  await said(speak, foot, (P) => footOf(asking(P, 2), warns(P.undone), discarding(P, 2)), () => [button(1), button(2), focused()]);
  await act(async () => void button(2).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await settled();
  assert.ok(focused() === one('[data-opens="discard"]'));
  assert.deepEqual(foot(), acting(es, warns(es.undone)));

  net.now = view([file('a.ts')], 't2');
  await arrive(room({ repoVersion: 2 }));
  await press(one('footer p[role="status"] button'));
  await click(button(3));
  await said(speak, foot, (P) => footOf(asking(P, 1), warns(P.undone), discarding(P, 1)));
  net.now = view([], 't3');
  await click(button(1));
  net.asked(`GET ${URL}`, `POST ${URL}/discard ${JSON.stringify({ token: 't2' })}`);
  assert.equal(done(), 1);
});

test('el campo del mensaje de commit dice de quién es la propuesta en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const { click } = patient(t);
  const net = network(t, view([file('a.ts')]));
  const first = { by: 'Ana', message: 'feat: uno' };
  const second = { by: 'Beto', message: 'feat: dos\n\nCon detalle.' };
  const { one, foot, arrive } = await reviewStage(t, room({ proposal: first }));
  const field = () => one('#commit-message') as HTMLTextAreaElement;
  const choice = () => one('footer p button');
  const shown = (P: Said, label: string, text: string, ...more: Lines[]) => footOf(messageField(label, text), ...more, tells(P.foot.commits(P.foot.writes(1))), committing(P));
  const later = (P: Said) => within('p', `"${P.foot.later('Beto', 'feat: dos')} "`, `button.small "${P.foot.useLater}"`);

  await click(one('[data-opens="commit"]'));
  await said(speak, foot, (P) => shown(P, P.foot.messageBy('Ana'), first.message), () => [field()]);
  await arrive(room());
  await said(speak, foot, (P) => shown(P, P.foot.messageByBefore('Ana'), first.message), () => [field()]);
  await typeInto(field(), 'fix: lo mío');
  await said(speak, foot, (P) => shown(P, P.foot.message, 'fix: lo mío'), () => [field()]);

  await arrive(room({ proposal: second }));
  await said(speak, foot, (P) => shown(P, P.foot.message, 'fix: lo mío', later(P)), () => [field(), choice()]);
  await press(choice());
  assert.ok(document.activeElement === field());
  await said(
    speak,
    () => [foot(), field().value],
    (P) => [shown(P, P.foot.messageBy('Beto'), second.message, within('p', `button.small "${P.foot.backToMine}"`)), second.message],
    () => [field(), choice(), document.activeElement],
  );
  await press(choice());
  await said(speak, () => [foot(), field().value], (P) => [shown(P, P.foot.message, 'fix: lo mío', later(P)), 'fix: lo mío'], () => [field(), choice()]);

  net.asked(`GET ${URL}`);
  net.now = view([], 't2');
  await click(one('.review-buttons button'));
  net.asked(`POST ${URL}/commit ${JSON.stringify({ token: 't1', message: 'fix: lo mío', head: 'h1' })}`);
});

test('lo que frena aplicar se dice en el idioma de la pantalla, con el botón que lo destraba', async (t) => {
  const speak = following(t);
  const { click } = patient(t);
  const a = file('a.ts');
  const b = file('b.ts');
  const net = network(t, view([a, b]));
  const { one, foot, fileOf, title, rowOf, arrive, done } = await reviewStage(t, room());
  const turnOf = (agentId: string) => room({ turn: { id: 't', agentId, startedAt: '' } });
  const stopped = { apply: false, discard: false };
  const way = () => one('footer p[role="status"] button');
  // El árbol comparado junta los textos seguidos: que el aviso sea un solo texto antes de su botón se mira aparte.
  const pieces = () => one('footer p[role="status"]').childNodes.length;
  let version = 1;
  const arriveWith = async (now: PendingChanges) => {
    net.now = now;
    await arrive(room({ repoVersion: ++version }));
  };

  await arrive(turnOf('ana'));
  await said(speak, foot, (P) => footOf(tells(P.foot.turn('Ana'), false), choices(P, stopped)));
  await arrive(turnOf('ya-no-esta'));
  await said(speak, foot, (P) => footOf(tells(P.foot.turnOfSomeone, false), choices(P, stopped)));

  await arrive(room({ archived: true }));
  await said(speak, foot, (P) => footOf(tells(P.foot.archived, false), choices(P, stopped)));
  const fileActions = () => [...fileOf('a.ts').querySelectorAll<HTMLButtonElement>('.review-file-actions button')].map(({ textContent, disabled }) => [textContent, disabled]);
  assert.deepEqual(fileActions(), [[es.discard, true]]);
  await arrive(room());
  assert.deepEqual(fileActions(), [[es.ask, false], [es.discard, false]]);
  await click(one('[data-opens="discard"]'));
  await arrive(turnOf('ana'));
  await said(speak, foot, (P) => footOf(asking(P, 2, P.foot.turn('Ana')), discarding(P, 2, false)), () => [one('footer strong')]);
  await arrive(room());
  await click(one('.review-buttons button:last-child'));

  await arriveWith(view([{ ...a, after: 'c\n' }, file('nuevo.ts')], 't2'));
  const summary = (P: Said) => [P.foot.changed(1), P.foot.added(1), P.foot.removed(1)].join(', ');
  await said(speak, foot, (P) => footOf(offering(P.foot.modified, P.foot.seeNew(summary(P))), choices(P, stopped)), () => [way()]);
  assert.equal(pieces(), 2);
  await press(way());
  assert.deepEqual(foot(), footOf(tells(es.foot.appliesAndTells(es.foot.writes(2), 'Ana')), choices(es)));

  await arriveWith({ ...net.now, head: 'h2' });
  await said(speak, foot, (P) => footOf(offering(P.foot.repoChanged, P.foot.refresh), choices(P, stopped)), () => [way()]);
  assert.equal(pieces(), 2);
  await press(way());

  const clash = { ...a, after: 'c\n', conflict: refusal(409, 'conflict_changed').problem };
  await arriveWith({ ...view([clash, file('nuevo.ts')], 't2'), head: 'h2' });
  await press(way());
  const blocked = (P: Said, count: number) => {
    const [before, after] = P.foot.conflicts(count);
    return footOf(stops(`"${before}"`, 'button.text-link.mono "a.ts"', `"${after}"`), choices(P, { apply: false }));
  };
  await press(rowOf('nuevo.ts'));
  assert.equal(title().textContent, 'nuevo.ts');
  await said(speak, foot, (P) => blocked(P, 1), () => [way()]);
  await press(way());
  await nextFrame();
  assert.deepEqual([title().textContent, document.activeElement === title()], ['a.ts', true]);

  await click(one('[data-opens="discard"]'));
  await said(speak, foot, (P) => footOf(asking(P, 2), discarding(P, 2)));
  await click(one('.review-buttons button:last-child'));

  await arriveWith({ ...view([clash, { ...file('nuevo.ts'), conflict: refusal(409, 'conflict_exists').problem }], 't2'), head: 'h2' });
  await press(way());
  await said(speak, foot, (P) => blocked(P, 2), () => [way()]);

  await arriveWith({ ...view([file('otro.ts')], 't3'), head: 'h2' });
  const replaced = (P: Said) => [P.foot.added(1), P.foot.removed(2)].join(', ');
  await said(speak, foot, (P) => footOf(offering(P.foot.modified, P.foot.seeNew(replaced(P))), choices(P, stopped)), () => [way()]);
  await press(way());

  await arriveWith(view([], 't4'));
  await said(speak, foot, (P) => footOf(offering(P.foot.gone, P.close), choices(P, stopped)), () => [way()]);
  assert.equal(pieces(), 2);
  assert.equal(done(), 0);
  await press(way());
  assert.equal(done(), 1);
  net.asked(...Array(7).fill(`GET ${URL}`));
});

test('por qué no se puede commitear, y un rechazo al aplicar con sus archivos, se dicen en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const { click } = patient(t);
  const a = file('a.ts');
  const net = network(t, view([a, file('src/b.ts')]));
  const { one, foot, alert, arrive, done } = await reviewStage(t, room());
  const field = () => one('#commit-message') as HTMLTextAreaElement;
  const effect = (P: Said) => P.foot.writes(2);
  const unable = (P: Said, why: string) => footOf(messageField(P.foot.message, 'fix: algo'), tells(why), committing(P, false));

  await click(one('[data-opens="commit"]'));
  await typeInto(field(), 'fix: algo');
  await arrive(room({ blind: { ana: 'thinking' } }));
  await said(speak, foot, (P) => unable(P, P.foot.noCommitBlind), () => [field()]);
  await click(one('.review-buttons button:last-child'));
  await said(speak, foot, (P) => footOf(tells(P.foot.applies(effect(P))), choices(P)));

  net.now = { ...net.now, head: null };
  await arrive(room({ repoVersion: 2 }));
  await press(one('footer p[role="status"] button'));
  await click(one('[data-opens="commit"]'));
  await said(speak, foot, (P) => unable(P, P.foot.noCommitGit), () => [field()]);
  await arrive(room({ repoVersion: 2, blind: { ana: 'thinking' } }));
  assert.deepEqual(foot(), unable(es, es.foot.noCommitBlind));
  await arrive(room({ repoVersion: 2 }));
  await click(one('.review-buttons button:last-child'));
  net.asked(`GET ${URL}`, `GET ${URL}`);

  const inFile = (path: string, reason: 'conflict_changed' | 'conflict_read_only') => refusal(409, 'conflict_in_file', { path, reason: refusal(409, reason) });
  const apply = `POST ${URL}/apply ${JSON.stringify({ token: 't1' })}`;
  net.next.push(coded(409, 'apply_conflicts', { count: 2, files: [inFile('a.ts', 'conflict_changed'), inFile('src/b.ts', 'conflict_read_only')] }));
  await click(one('.review-buttons button'));
  await said(speak, alert, (P) => P.conflictsIn([['a.ts', P.changed], ['src/b.ts', P.readOnly]]));
  net.next.push(coded(409, 'apply_conflicts', { count: 1, files: [inFile('a.ts', 'conflict_changed')] }));
  await click(one('.review-buttons button'));
  await said(speak, alert, (P) => P.conflictsIn([['a.ts', P.changed]]));
  net.next.push(answer({ message: 'respaldo', code: 'apply_conflicts', values: { count: 2, files: [inFile('a.ts', 'conflict_changed').problem, 'un archivo que esta versión no entiende'] } }, 409));
  await click(one('.review-buttons button'));
  await said(speak, alert, () => 'respaldo');
  net.asked(apply, apply, apply);

  net.now = view([], 't2');
  await click(one('.review-buttons button'));
  net.asked(apply);
  assert.deepEqual([done(), alert()], [1, null]);
});
