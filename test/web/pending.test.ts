import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { Ask, PendingChange, PendingChanges, Room, Run } from '../../src/shared/types.ts';
import { following, mount, notLoaded, outline, settled, web } from './mount.ts';

const { PendingTab } = await web<typeof import('../../src/web/PendingTab.tsx')>('PendingTab.tsx');
const { describeMoment, dayOf } = await web<typeof import('../../src/web/days.ts')>('days.ts');

type Answer = () => Response | Promise<Response>;
type Speak = ReturnType<typeof following>;
type Refused = Parameters<typeof refusal> extends [number, ...infer Call] ? Call : never;
type Lines = string[];

const es = {
  askOf: (name: string) => `Pedido de ${name}`,
  asksYou: (name: string) => `${name} te pide:`,
  answer: 'Responder',
  answerTo: (name: string) => `Responder a ${name}`,
  see: 'Ver',
  seeMessageOf: (name: string) => `Ver el mensaje de ${name}`,
  done: 'Listo',
  doneOf: (name: string) => `Listo, el pedido de ${name}`,
  doneAll: 'Listo todo',
  raiseOf: (name: string) => `Propuesta de ${name} para la mesa`,
  proposes: (name: string) => `${name} propone mandar a la mesa:`,
  send: 'Enviar',
  sendLabel: (name: string) => `Enviar a la mesa la propuesta de ${name}`,
  edit: 'Editar',
  editLabel: (name: string) => `Editar la propuesta de ${name} antes de enviarla`,
  discard: 'Descartar',
  discardLabel: (name: string) => `Descartar la propuesta de ${name}`,
  files: 'Archivos para aplicar',
  filesToApply: (count: number) => `${count} ${count === 1 ? 'archivo' : 'archivos'} para aplicar`,
  review: 'Revisar',
  ready: {
    files: (count: number) => (count === 1 ? 'Listo para aplicar: 1\u00a0archivo' : `Listos para aplicar: ${count}\u00a0archivos`),
    by: (name: string, count: number, minutes: number) => `${name} ${count === 1 ? 'lo marcó como listo' : 'los marcó como listos'} hace ${minutes} min.`,
    preparing: 'Archivos que todavía no están listos',
    count: (count: number) => `${count}\u00a0${count === 1 ? 'archivo' : 'archivos'}`,
    notYet: (name: string, count: number) => `${name} avisa que todavía no ${count === 1 ? 'está listo' : 'están listos'}.`,
    stalled: (name: string, count: number, minutes: number) => `${name} avisó que todavía no ${count === 1 ? 'está listo' : 'están listos'}. Última novedad: hace ${minutes} min.`,
    changed: (count: number): string => (count === 1 ? 'Cambió después de marcarlo como listo.' : 'Cambiaron después de marcarlos como listos.'),
  },
  empty: 'Nada por ahora. Acá aparecen los comandos para aprobar, los pedidos y las propuestas de los agentes, y los archivos para aplicar.',
  ignored: 'No se tomó el clic: la lista recién se abrió o cambió. Fijate y volvé a tocar.',
  someAgent: 'Un agente',
  run: {
    title: (name: string) => `${name} pide permiso para correr este comando`,
    reason: (reason: string) => `Motivo: ${reason}`,
    stale: 'Los cambios se modificaron después del pedido. Rechazalo y pedile que lo haga de nuevo.',
    copyOnly: 'Corre en una copia de tu carpeta como está ahora. No hay cambios pendientes.',
    copyWith: 'Corre en una copia de tu carpeta como está ahora, más estos cambios:',
    seeAll: (count: number) => `Ver los ${count} archivos`,
    unreadable: 'No se pudieron leer los cambios. No anda.',
    retry: 'Volver a intentar',
    user: 'Corre con tu usuario: puede acceder a tus archivos y a internet.',
    approve: 'Correr',
    reject: 'Rechazar',
    seeChanges: 'Ver cambios',
    sensitive: 'puede cambiar lo que se ejecuta: revisalo bien',
  },
  told: {
    room_not_found: 'No existe esa sala.\nSalas disponibles:\n- Otra (un-id)',
    run_request_gone: 'Ese pedido ya no está vigente.',
    run_request_stale: 'Los cambios ya no son los del pedido. Pedile al agente que lo haga de nuevo.',
    changes_stale: 'Los cambios ya no son los que estabas viendo. Revisalos de nuevo.',
    app_closing: 'La app se está cerrando.',
    blind_round_running: 'Primero tiene que terminar la ronda a ciegas.',
    run_busy: 'Ya hay una corrida en curso en la sala Otra.',
  },
};

type Said = typeof es;

const en: Said = {
  askOf: (name) => `Request from ${name}`,
  asksYou: (name) => `${name} asks you:`,
  answer: 'Reply',
  answerTo: (name) => `Reply to ${name}`,
  see: 'View',
  seeMessageOf: (name) => `View ${name}'s message`,
  done: 'Done',
  doneOf: (name) => `Mark ${name}'s request as done`,
  doneAll: 'Mark all as done',
  raiseOf: (name) => `${name}'s proposal for the table`,
  proposes: (name) => `${name} proposes sending this to the table:`,
  send: 'Send',
  sendLabel: (name) => `Send ${name}'s proposal to the table`,
  edit: 'Edit',
  editLabel: (name) => `Edit ${name}'s proposal before sending it`,
  discard: 'Discard',
  discardLabel: (name) => `Discard ${name}'s proposal`,
  files: 'Files to apply',
  filesToApply: (count) => `${count} ${count === 1 ? 'file' : 'files'} to apply`,
  review: 'Review',
  ready: {
    files: (count) => `Ready to apply: ${count}\u00a0${count === 1 ? 'file' : 'files'}`,
    by: (name, count, minutes) => `${name} marked ${count === 1 ? 'it' : 'them'} as ready ${minutes} min ago.`,
    preparing: "Files that aren't ready yet",
    count: (count) => `${count}\u00a0${count === 1 ? 'file' : 'files'}`,
    notYet: (name, count) => `${name} says ${count === 1 ? "it isn't" : "they aren't"} ready yet.`,
    stalled: (name, count, minutes) => `${name} said ${count === 1 ? "it isn't" : "they aren't"} ready yet. Last update: ${minutes} min ago.`,
    changed: (count) => `${count === 1 ? 'It' : 'They'} changed after being marked as ready.`,
  },
  empty: 'Nothing for now. Commands to approve, requests and proposals from agents, and files to apply show up here.',
  ignored: 'The click was ignored: the list just opened or changed. Check it and click again.',
  someAgent: 'An agent',
  run: {
    title: (name) => `${name} asks for permission to run this command`,
    reason: (reason) => `Reason: ${reason}`,
    stale: 'The changes were updated after the request. Reject it and ask the agent to make a new one.',
    copyOnly: 'It runs in a copy of your folder as it is now. There are no pending changes.',
    copyWith: 'It runs in a copy of your folder as it is now, plus these changes:',
    seeAll: (count) => `See all ${count} files`,
    unreadable: "Couldn't read the changes. No anda.",
    retry: 'Try again',
    user: 'It runs under your user account: it can access your files and the internet.',
    approve: 'Run',
    reject: 'Reject',
    seeChanges: 'See changes',
    sensitive: 'can change what gets run: review it carefully',
  },
  told: {
    room_not_found: "That room doesn't exist.\nAvailable rooms:\n- Otra (un-id)",
    run_request_gone: 'That request is no longer pending.',
    run_request_stale: 'The changes are no longer the ones in the request. Ask the agent to make a new request.',
    changes_stale: 'The changes are no longer the ones you were looking at. Check them again.',
    app_closing: 'The app is closing.',
    blind_round_running: 'The blind round has to finish first.',
    run_busy: 'A run is already in progress in the room Otra.',
  },
};

const CHANGES = '/api/rooms/plan/changes';
const RUNS = '/api/rooms/plan/runs';
const closing = (...seqs: number[]) => `POST /api/rooms/plan/asks/done ${JSON.stringify({ seqs })}`;
const NOTICE = 'p.pending-ignored[role="status"]';
const commits = (busy = false) => `[aria-disabled="${busy}"][data-commits="true"]`;

const at = (daysAgo: number, hour: number) => new Date(2026, 11, 15 - daysAgo, hour).toISOString();
const stopClock = (t: TestContext) => t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 15, 12) });
const moment = (when: string) => describeMoment(Date.parse(when), dayOf(Date.now()));

const ask = (seq: number, agentId: string, text: string, hour: number): Ask => ({ seq, agentId, text, at: at(0, hour) });
const file = (path: string, sensitive = false) => ({ path, sensitive }) as PendingChange;
const view = (files: PendingChange[], token = 't1'): PendingChanges => ({ token, head: 'h1', files });
const request = (over: Partial<Run> = {}): Run => ({
  id: 'r1', repo: 'C:\\Salas\\repo', command: 'npm test', state: 'pending', requestedBy: 'ana', requesterName: 'Ana', reason: 'ver si anda', repoVersion: 1, exitCode: null,
  startedAt: null, ...over,
});
const room = (over: Partial<Room> = {}) =>
  ({
    id: 'plan', repoVersion: 1, editor: 'ana', turn: null, pendingChanges: 0, asks: [], raises: [], run: null,
    participants: [{ id: 'ana', name: 'Ana', adapter: 'claude-code', muted: false }, { id: 'beto', name: 'Beto', adapter: 'codex', muted: false }, { id: 'human', name: 'Ada', adapter: 'human' }],
    ...over,
  }) as unknown as Room;

const answer = (body: unknown, status = 200): Answer => () => Response.json(body, { status });
const coded = (status: number, ...call: Refused): Answer => answer(refusal(status, ...call).problem, status);
const BROKEN = answer({ message: 'No anda.' }, 500);
const NO_ROOM = coded(404, 'room_not_found', { rooms: '\n- Otra (un-id)' });

function held() {
  let release!: (answer: Answer) => void;
  const waiting = new Promise<Answer>((resolve) => (release = resolve));
  return { answer: (async () => (await waiting)()) as Answer, release };
}

function network(t: TestContext, now = view([])) {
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

// La prueba lleva el reloj: el medio segundo que esperan los botones no pasa de verdad, y su borde es exacto.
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
async function said<T>(speak: Speak, read: () => T, expected: (P: Said) => T, kept: () => unknown[]) {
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

async function stage(t: TestContext, first: Room) {
  let set!: (next: Room) => void;
  let cover!: (reviewing: boolean) => void;
  const calls: string[] = [];
  function Stage() {
    const [shown, setShown] = useState(first);
    const [reviewing, setReviewing] = useState(false);
    set = setShown;
    cover = setReviewing;
    return createElement(PendingTab, {
      room: shown,
      reviewing,
      onAnswer: (name: string) => void calls.push(`responder a ${name}`),
      onShowMessage: (seq: number) => void calls.push(`ver ${seq}`),
      onReview: (fromRun: string | null) => void calls.push(`revisar ${fromRun}`),
    });
  }
  t.after(() => localStorage.clear());
  const { container } = await mount(t, createElement(Stage));
  await settled();
  const one = (selector: string) => container.querySelector(selector)!;
  return {
    calls,
    one,
    shown: () => [...container.children].flatMap((each) => outline(each)),
    parts: () => [...container.querySelectorAll('*')],
    labelled: (label: string) => one(`button[aria-label="${label}"]`),
    named: (text: string) => [...container.querySelectorAll('button')].find((button) => button.textContent === text)!,
    alerts: () => [...container.querySelectorAll('p.error')].flatMap((alert) => outline(alert)),
    notice: () => one('.pending-ignored').textContent,
    arrive: async (next: Room) => {
      await act(() => set(next));
      await settled();
      await settled();
    },
    review: async (reviewing: boolean) => {
      await act(() => cover(reviewing));
      await settled();
    },
  };
}

const alertOf = (problem: string) => `p.error[role="alert"] "${problem}"`;
const askOf = (P: Said, name: string, { text, at: when }: Ask, busy = false) =>
  within(
    `section[tabindex="-1"][aria-label="${P.askOf(name)}"]`,
    within('p', `strong "${P.asksYou(name)}"`, '" "', `bdi "${text}"`, '" "', `time.muted[datetime="${when}"] "${moment(when)}"`),
    within(
      'div.pending-actions',
      `button.secondary[aria-label="${P.answerTo(name)}"] "${P.answer}"`,
      `button.plain[aria-label="${P.seeMessageOf(name)}"] "${P.see}"`,
      `button.plain[aria-label="${P.doneOf(name)}"]${commits(busy)} "${P.done}"`,
    ),
  );
const raiseOf = (P: Said, name: string, { text, at: when }: Ask) =>
  within(
    `section[tabindex="-1"][aria-label="${P.raiseOf(name)}"]`,
    within('p', `strong "${P.proposes(name)}"`, '" "', `time.muted[datetime="${when}"] "${moment(when)}"`),
    within('blockquote.raise-text', `bdi "${text}"`),
    within(
      'div.pending-actions',
      `button.secondary[aria-label="${P.sendLabel(name)}"]${commits()} "${P.send}"`,
      `button.plain[aria-label="${P.editLabel(name)}"][aria-disabled="false"] "${P.edit}"`,
      `button.plain[aria-label="${P.discardLabel(name)}"]${commits()} "${P.discard}"`,
    ),
  );
const allDone = (P: Said, busy = false) => within('div.pending-all', `button.plain${commits(busy)} "${P.doneAll}"`);
const marked = (about: string, note?: string) => within('p.changes-mark', ...(note ? [`bdi "${note}"`] : []), `span.muted "${about}"`);
const filesOf = (P: Said, count: number, ...mark: Lines[]) =>
  within(`section.pending-files[tabindex="-1"][aria-label="${P.files}"]`, within('div', `span "${P.filesToApply(count)}"`, ...mark), `button.secondary "${P.review}"`);
const tab = (...below: (string | Lines)[]): Lines => [...within('div.pending', ...below), NOTICE];

test('la pestaña «Te toca» muestra cada pedido, propuesta y archivo en el idioma de la pantalla', async (t) => {
  stopClock(t);
  const speak = following(t);
  const { click } = patient(t);
  const net = network(t);
  const { shown, parts, calls, labelled, named, arrive } = await stage(t, room());
  await said(speak, shown, (P) => tab(`p.muted "${P.empty}"`), parts);

  const first = ask(7, 'ana', '¿SQLite o Postgres?', 10);
  await arrive(room({ asks: [first] }));
  (labelled(es.seeMessageOf('Ana')) as HTMLElement).focus();
  await said(speak, shown, (P) => tab(askOf(P, 'Ana', first)), () => [document.activeElement, ...parts()]);
  await press(labelled(es.answerTo('Ana')));
  await press(labelled(es.seeMessageOf('Ana')));
  assert.deepEqual(calls.splice(0), ['responder a Ana', 'ver 7']);

  const second = ask(9, 'ido', '¿Y el puerto?', 11);
  const raise = ask(12, 'beto', 'Vamos con SQLite', 9);
  await arrive(room({ asks: [first, second], raises: [raise], pendingChanges: 3 }));
  await said(speak, shown, (P) => tab(askOf(P, 'Ana', first), askOf(P, P.someAgent, second), raiseOf(P, 'Beto', raise), allDone(P), filesOf(P, 3)), parts);
  await arrive(room({ asks: [first, second], raises: [raise], pendingChanges: 1 }));
  const all = (P: Said, busy = false) => [askOf(P, 'Ana', first, busy), askOf(P, P.someAgent, second, busy), raiseOf(P, 'Beto', raise), allDone(P, busy), filesOf(P, 1)];
  await said(speak, shown, (P) => tab(...all(P)), parts);

  const slow = held();
  net.next.push(slow.answer);
  await click(labelled(es.doneOf('Ana')));
  await said(speak, shown, (P) => tab(...all(P, true)), parts);
  await click(labelled(es.doneOf(es.someAgent)));
  await click(named(es.doneAll));
  net.asked(closing(7));
  slow.release(answer({}));
  await settled();
  assert.deepEqual(shown(), tab(...all(es)));

  await click(labelled(es.doneOf('Ana')));
  await click(labelled(es.doneOf(es.someAgent)));
  await click(named(es.doneAll));
  net.asked(closing(7), closing(9), closing(7, 9));
  await press(named(es.review));
  assert.deepEqual(calls.splice(0), ['revisar null']);

  net.next.push(NO_ROOM);
  await click(named(es.doneAll));
  await said(speak, shown, (P) => tab(...all(P), alertOf(P.told.room_not_found)), parts);
  net.asked(closing(7, 9));
});

test('los archivos dicen si quien los editó los dio por listos, y los que no lo están no esperan a la persona', async (t) => {
  stopClock(t);
  const speak = following(t);
  network(t);
  const { shown, parts, calls, named, arrive } = await stage(t, room());
  const note = 'El envío se cobra aparte';
  const files = (pendingChanges: number, state: NonNullable<Room['changesMark']>['state'], minutes: number) =>
    room({ pendingChanges, changesMark: { state, by: 'Ana', note: state === 'changed' ? null : note, at: new Date(Date.now() - minutes * 60_000).toISOString() } });

  for (const count of [12, 1]) {
    await arrive(files(count, 'ready', 5));
    await said(speak, shown, (P) => tab(within(
      `section.pending-files[tabindex="-1"][aria-label="${P.files}"]`,
      within('div', `strong "${P.ready.files(count)}"`, marked(P.ready.by('Ana', count, 5), note)),
      `button.secondary "${P.review}"`,
    )), parts);
    await arrive(files(count, 'preparing', 14));
    await said(speak, shown, (P) => tab(within(
      `section.pending-files[tabindex="-1"][aria-label="${P.ready.preparing}"]`,
      within('div.muted', `span "${P.ready.count(count)}"`, marked(P.ready.notYet('Ana', count), note)),
      `button.plain "${P.see}"`,
    )), parts);
    await press(named(es.see));
    assert.deepEqual(calls.splice(0), ['revisar null']);
    await arrive(files(count, 'preparing', 15));
    await said(speak, shown, (P) => tab(filesOf(P, count, marked(P.ready.stalled('Ana', count, 15), note))), parts);
    await arrive(files(count, 'changed', 1));
    await said(speak, shown, (P) => tab(filesOf(P, count, marked(P.ready.changed(count)))), parts);
  }
});

test('un clic sobre lo que recién apareció no cuenta, y el aviso lo dice en el idioma de la pantalla', async (t) => {
  stopClock(t);
  const speak = following(t);
  const { pass, click } = patient(t);
  const net = network(t);
  const { one, parts, notice, review } = await stage(t, room({ asks: [ask(7, 'ana', '¿SQLite o Postgres?', 10)] }));
  const done = () => one('button[data-commits]');

  await press(done());
  net.asked();
  await said(speak, notice, (P) => P.ignored, parts);
  await click(done());
  net.asked(closing(7));
  assert.equal(notice(), '');

  // Con la espera de la lista ya vencida, lo único que frena estos clics es el cambio de idioma.
  await settled();
  pass(600);
  await speak('en');
  await settled();
  await press(done());
  pass(499);
  await press(done());
  net.asked();
  assert.equal(notice(), en.ignored);
  pass(1);
  await press(done());
  net.asked(closing(7));
  assert.equal(notice(), '');
  await speak('es');

  // Un clic que empezó antes del cambio no cuenta, por más que se suelte después de la espera. Con la barra espaciadora, tampoco.
  const starts = [new window.Event('pointerdown', { bubbles: true }), new window.KeyboardEvent('keydown', { key: ' ', bubbles: true })];
  for (const [index, start] of starts.entries()) {
    await settled();
    pass(600);
    await act(async () => void done().dispatchEvent(start));
    pass(1);
    await speak(index === 0 ? 'en' : 'es');
    await settled();
    pass(600);
    await press(done());
    net.asked();
  }

  await click(done());
  await review(true);
  await review(false);
  pass(499);
  await press(done());
  pass(1);
  await press(done());
  net.asked(closing(7), closing(7));
});

test('si se va la sección que tenía el foco, el foco pasa a la que queda en su lugar y, si no queda ninguna, al campo de mensaje o a la pestaña', async (t) => {
  network(t);
  const first = ask(7, 'ana', '¿SQLite o Postgres?', 10);
  const second = ask(9, 'beto', '¿Y el puerto?', 11);
  const raise = ask(12, 'beto', 'Vamos con SQLite', 9);
  const tabButton = document.body.appendChild(Object.assign(document.createElement('button'), { id: 'tab-pending' }));
  const composer = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'composer' }));
  const field = composer.appendChild(document.createElement('textarea'));
  t.after(() => [tabButton, composer].forEach((each) => each.remove()));
  const { one, labelled, named, arrive } = await stage(t, room({ asks: [first, second], raises: [raise] }));
  const ofAna = () => one(`section[aria-label="${es.askOf('Ana')}"]`);
  const ofBeto = () => one(`section[aria-label="${es.askOf('Beto')}"]`);
  const proposal = () => one(`section[aria-label="${es.raiseOf('Beto')}"]`);
  const focus = (element: Element) => (element as HTMLElement).focus();
  const shows = (asks: Ask[], raises: Ask[] = []) => arrive(room({ asks, raises }));

  focus(tabButton);
  await shows([first, second]);
  assert.equal(document.activeElement, tabButton);

  await shows([first, second], [raise]);
  focus(named(es.doneAll));
  await shows([second], [raise]);
  assert.equal(document.activeElement, ofBeto());

  await shows([first, second], [raise]);
  assert.equal(document.activeElement, ofBeto());
  await shows([first], [raise]);
  assert.equal(document.activeElement, proposal());
  await shows([first]);
  assert.equal(document.activeElement, ofAna());

  await shows([first, second], [raise]);
  focus(labelled(es.seeMessageOf('Ana')));
  await shows([second], [raise]);
  assert.equal(document.activeElement, ofBeto());

  await shows([]);
  assert.equal(document.activeElement, field);

  await shows([first]);
  focus(labelled(es.seeMessageOf('Ana')));
  composer.remove();
  await shows([]);
  assert.equal(document.activeElement, tabButton);
});

const rows = (P: Said, files: PendingChange[]) =>
  within('ul.run-files', ...files.map(({ path, sensitive }) => within('li', `span.mono "${path}"`, ...(sensitive ? [`span.sensitive " · ${P.run.sensitive}"`] : []))));
const copy = (P: Said, about: string, lists: Lines[] = [], unreadable = false) => [
  `p.muted "${about}"`,
  ...lists.flat(),
  ...(unreadable ? notLoaded(P.run.unreadable, P.run.retry) : []),
  `p.muted "${P.run.user}"`,
];
type Off = 'atMount' | 'afterwards';
// Un atributo que se va y vuelve queda al final de la lista.
const approve = (P: Said, off?: Off, busy = false) =>
  `button.primary.approve${off === 'atMount' ? '[disabled=""]' : ''}${commits(busy)}${off === 'afterwards' ? '[disabled=""]' : ''} "${P.run.approve}"`;
const permit = (P: Said, about: Lines, { off, changes = false, busy = false }: { off?: Off; changes?: boolean; busy?: boolean } = {}) =>
  tab(
    within(
      'section[tabindex="-1"][aria-labelledby="run-title"]',
      `h2[id="run-title"] "${P.run.title('Ana')}"`,
      within('div.run-requested', 'code.command-text "npm test"'),
      `p "${P.run.reason('ver si anda')}"`,
      ...about,
      within(
        'div.pending-actions',
        approve(P, off, busy),
        `button.secondary${commits(busy)} "${P.run.reject}"`,
        ...(changes ? [`button.plain "${P.run.seeChanges}"`] : []),
      ),
    ),
  );

test('el pedido de permiso dice qué va a correr y con qué cambios, en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t);
  const first = held();
  net.next.push(first.answer);
  const { one, shown, parts, calls, named, arrive } = await stage(t, room({ run: request() }));
  const refocus = async () => {
    await act(async () => void globalThis.window.dispatchEvent(new globalThis.window.Event('focus')));
    await settled();
  };

  await said(speak, shown, (P) => permit(P, copy(P, P.run.copyWith), { off: 'atMount' }), parts);
  first.release(BROKEN);
  await settled();
  await said(speak, shown, (P) => permit(P, copy(P, P.run.copyWith, [], true), { off: 'atMount' }), parts);

  await refocus();
  await said(speak, shown, (P) => permit(P, copy(P, P.run.copyOnly)), parts);
  net.next.push(BROKEN);
  await refocus();
  await said(speak, shown, (P) => permit(P, copy(P, P.run.copyOnly, [], true)), parts);
  await press(named(es.run.retry));
  await said(speak, shown, (P) => permit(P, copy(P, P.run.copyOnly)), parts);
  net.asked(...Array<string>(4).fill(`GET ${CHANGES}`));

  const few = [file('src/a.ts'), file('package.json', true)];
  net.now = view(few);
  await arrive(room({ repoVersion: 2, run: request({ repoVersion: 2 }) }));
  await said(speak, shown, (P) => permit(P, copy(P, P.run.copyWith, [rows(P, few)]), { changes: true }), parts);
  await press(named(es.run.seeChanges));
  assert.deepEqual(calls.splice(0), ['revisar r1']);

  const many = (count: number, sensitive: number) => Array.from({ length: count }, (_, index) => file(`src/${index}.ts`, index < sensitive));
  for (const [version, count, sensitive, listed, folded] of [[3, 9, 0, 0, true], [4, 9, 2, 2, true], [5, 9, 9, 9, false], [6, 8, 1, 8, false]] as const) {
    const files = many(count, sensitive);
    net.now = view(files);
    await arrive(room({ repoVersion: version, run: request({ repoVersion: version }) }));
    const lists = (P: Said, open = false) => [
      ...(listed > 0 ? [rows(P, files.slice(0, listed))] : []),
      ...(folded ? [within(`details${open ? '[open=""]' : ''}`, `summary "${P.run.seeAll(count)}"`, rows(P, files))] : []),
    ];
    await said(speak, shown, (P) => permit(P, copy(P, P.run.copyWith, lists(P)), { changes: true }), parts);
    if (!folded) continue;
    const unfold = (open: boolean) => act(async () => void ((one('details') as HTMLDetailsElement).open = open));
    await unfold(true);
    (one('summary') as HTMLElement).focus();
    assert.equal(document.activeElement, one('summary'));
    await said(speak, shown, (P) => permit(P, copy(P, P.run.copyWith, lists(P, true)), { changes: true }), () => [document.activeElement, ...parts()]);
    await unfold(false);
  }

  await arrive(room({ repoVersion: 7, run: request({ repoVersion: 6 }) }));
  await said(speak, shown, (P) => permit(P, [`p.error "${P.run.stale}"`], { off: 'afterwards', changes: true }), parts);
  await arrive(room({ repoVersion: 7, run: request({ repoVersion: 7, requesterName: 'Beto', reason: null }) }));
  await said(
    speak,
    () => shown().slice(2, 6),
    (P) => [`    h2[id="run-title"] "${P.run.title('Beto')}"`, '    div.run-requested', '      code.command-text "npm test"', `    p "${P.run.reason('')}"`],
    parts,
  );
  net.asked(...Array<string>(6).fill(`GET ${CHANGES}`));
});

test('aceptar o rechazar el pedido manda lo que se vio, una sola vez, y cada rechazo se lee en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const { click } = patient(t);
  const changed = [file('src/a.ts')];
  const net = network(t, view(changed, 't7'));
  const { shown, parts, named, alerts, notice } = await stage(t, room({ run: request() }));
  const approving = `POST ${RUNS}/r1/approve ${JSON.stringify({ token: 't7' })}`;
  const rejecting = `POST ${RUNS}/r1/reject {}`;
  const tree = (P: Said, busy = false) => permit(P, copy(P, P.run.copyWith, [rows(P, changed)]), { changes: true, busy });

  for (const hasty of [es.run.approve, es.run.reject]) {
    await press(named(hasty));
    assert.equal(notice(), es.ignored);
  }
  net.asked(`GET ${CHANGES}`);

  const refusals: [keyof Said['told'], Answer][] = [
    ['room_not_found', NO_ROOM],
    ['run_request_gone', coded(409, 'run_request_gone')],
    ['run_request_stale', coded(409, 'run_request_stale')],
    ['changes_stale', coded(409, 'changes_stale')],
    ['app_closing', coded(409, 'app_closing')],
    ['blind_round_running', coded(409, 'blind_round_running')],
    ['run_busy', coded(409, 'run_busy', { room: 'Otra' })],
  ];
  for (const [code, refused] of refusals) {
    net.next.push(refused);
    await click(named(es.run.approve));
    await said(speak, alerts, (P) => [alertOf(P.told[code])], parts);
  }
  net.asked(...Array<string>(refusals.length).fill(approving));

  for (const [first, sent] of [[es.run.approve, approving], [es.run.reject, rejecting]] as const) {
    const slow = held();
    net.next.push(slow.answer);
    await click(named(first));
    await said(speak, shown, (P) => tree(P, true), parts);
    await click(named(es.run.reject));
    await click(named(es.run.approve));
    net.asked(sent);
    slow.release(answer({}));
    await settled();
    assert.deepEqual(shown(), tree(es));
  }

  net.next.push(coded(409, 'run_request_gone'));
  await click(named(es.run.reject));
  await said(speak, alerts, (P) => [alertOf(P.told.run_request_gone)], parts);
  await click(named(es.run.reject));
  assert.deepEqual(alerts(), []);
  net.asked(rejecting, rejecting);
});

test('rechazar el pedido no depende de los cambios: se puede sin haberlos leído y con el pedido viejo', async (t) => {
  const speak = following(t);
  const { click } = patient(t);
  const net = network(t);
  net.next.push(BROKEN);
  const { named, alerts, arrive } = await stage(t, room({ run: request() }));
  const approve = (P: Said) => named(P.run.approve) as HTMLButtonElement;
  const rejecting = `POST ${RUNS}/r1/reject {}`;

  assert.deepEqual([approve(es).disabled, alerts()], [true, [`p.error "${es.run.unreadable}"`]]);
  await click(approve(es));
  await click(named(es.run.reject));
  net.asked(`GET ${CHANGES}`, rejecting);

  await arrive(room({ repoVersion: 2, run: request() }));
  await speak('en');
  assert.deepEqual([approve(en).disabled, alerts()], [true, [`p.error "${en.run.stale}"`]]);
  await click(approve(en));
  await click(named(en.run.reject));
  net.asked(`GET ${CHANGES}`, rejecting);
});
