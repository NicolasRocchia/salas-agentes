import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal, relayed } from '../../src/server/errors.ts';
import type { EventType, MetasalaStatus, Participant, Room, RoomEvent } from '../../src/shared/types.ts';
import { passNote } from '../stored-notes.ts';
import { following, mount, readable, settled, typeInto, web } from './mount.ts';

const { Chat } = await web<typeof import('../../src/web/Chat.tsx')>('Chat.tsx');
const { changeUnsent } = await web<typeof import('../../src/web/draft.ts')>('draft.ts');

const person: Participant = { id: 'human', name: 'Nico', adapter: 'human', model: null, color: null, muted: false, role: null };
const agent = (name: string, fields: Partial<Participant> = {}): Participant => ({
  id: name.toLowerCase(), name, adapter: 'codex', model: null, color: null, muted: false, role: null, ...fields,
});
const room = (participants: Participant[], fields: Partial<Room> = {}): Room => ({
  id: 'plan', name: 'Plan de obra', status: 'idle', paused: false,
  rules: { responders: 'mentioned', maxAgentMessagesPerRound: 3, unlimited: false, metasalaLiftsLimit: false },
  roundMessages: 0, participants, colors: {}, turn: null, blind: null, queue: [], repo: null, absentReaders: [], editor: null,
  commands: [], run: null, proposal: null, changesMark: null, asks: [], linkedSince: null, spokesperson: null, raises: [], repoVersion: 0,
  pendingChanges: 0, documentVersion: 0, lastMessageSeq: 0, lastMentionSeq: 0, createdAt: '2026-12-01T12:00:00.000Z', ...fields,
});

const at = (daysAgo: number, hour: number) => new Date(2026, 11, 15 - daysAgo, hour).toISOString();
const stopClock = (t: TestContext) => t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 15, 12) });

function log() {
  let seq = 0;
  const events: RoomEvent[] = [];
  const add = (type: EventType, author: string, body: string | null, fields: Partial<RoomEvent> = {}) => {
    const event: RoomEvent = {
      seq: ++seq, roomId: 'plan', type, author: author === 'Nico' ? 'human' : author.toLowerCase(), authorName: author, body,
      mentions: [], attachments: [], document: null, turn: null, blind: false, unsent: false, repoFiles: [], repoChanged: [],
      called: [], ask: null, via: null, readsRepo: false, metasala: null, direct: false, raise: null, createdAt: at(0, 12), ...fields,
    };
    events.push(event);
    return event;
  };
  return { events, add };
}

function network(t: TestContext, status: MetasalaStatus | null = null, refused: object | null = null) {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET' }: { method?: string } = {}) => {
    const call = `${method} ${url}`;
    if (call === 'GET /api/rooms/plan/metasala') return Response.json({ status });
    calls.push(call);
    return Response.json(refused, { status: 409 });
  });
  return calls;
}

const chatOf = (shown: Room, events: RoomEvent[], read?: number) =>
  createElement(Chat, {
    ref: null, room: shown, events, reviewing: false, sidebarButton: null, sheet: null, onSheet() {}, greeting: null,
    onGreetingUsed() {}, read, onRead() {}, covered: false, onShowPending() {}, onReview() {}, onGoTo: null,
  });

const press = (button: Element) => act(async () => (button as HTMLElement).click());
const openSearch = () => act(() => void window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true }) as unknown as Event));
const tabsOf = (container: Element) => [...container.querySelectorAll('.tab-list button')];
const read = (found: Element) => readable(found).join(' | ');
const textsOf = (root: Element, selector: string) => [...root.querySelectorAll(selector)].map((found) => found.textContent!.replace(/\s+/g, ' ').trim());
const marksOf = (message: Element) => [...message.querySelectorAll('.message-author > span')].slice(1).map(read).join(' + ');

// Lo que se lee de la charla, sin lo que quedó dentro de una tanda plegada.
function said(container: Element) {
  const shown = container.cloneNode(true) as Element;
  for (const hidden of shown.querySelectorAll('[hidden]')) hidden.remove();
  const all = (selector: string) => [...shown.querySelectorAll(selector)];
  return {
    log: shown.querySelector('#chat-messages')!.getAttribute('aria-label'),
    days: textsOf(shown, '.day-line'),
    news: textsOf(shown, '.new-line'),
    folds: textsOf(shown, '.fold-line'),
    notices: all('.notice:not(.day-line):not(.new-line)').map(read),
    marks: all('.message').map((message) => `${message.querySelector('.message-body')!.textContent}: ${marksOf(message)}`).filter((line) => !line.endsWith(': ')),
    asks: textsOf(shown, '.message-ask'),
    more: textsOf(shown, '.fold-toggle'),
    images: all('.attached-image').map(read),
    jumps: textsOf(shown, '.jump-new'),
  };
}

function conversation() {
  const { events, add } = log();
  add('message', 'Nico', 'Arranco la sala.', { createdAt: at(3, 9) });
  add('join', 'Ana', null, { createdAt: at(1, 9) });
  add('join', 'Beto', null, { createdAt: at(1, 9), readsRepo: true });
  add('repo', 'Nico', 'Los agentes pueden leer el repo.', { createdAt: at(1, 9), via: 'other' });
  add('rules', 'Nico', 'Reglas: responden los mencionados.', { createdAt: at(1, 9), via: 'unknown' });
  add('message', 'Nico', '@Ana contame', { createdAt: at(1, 10), called: ['ana'] });
  for (const body of ['Ana1 largo', 'Ana2', 'Ana3', 'Ana4', 'Ana5']) add('message', 'Ana', body, { createdAt: at(1, 10) });
  const mine = add('message', 'Nico', '@Ana y @Beto sigan', { called: ['ana', 'beto'] });
  const asks = add('message', 'Ana', 'Elegí la base.', { mentions: ['human'], ask: 'Elegí la base' });
  add('message', 'Ana', 'Ya está.', { ask: 'Otra cosa' });
  add('message', 'Beto', 'Mi respuesta.', { blind: true, unsent: true });
  add('message', 'Mesa', 'Desde la mesa.', { metasala: { voice: 'Sala de Bea', own: false, echoOf: null }, direct: true });
  const sent = add('raise', 'Nico', 'Lo nuestro.', { raise: { request: null, edited: false } });
  add('message', 'Mesa', 'Lo nuestro.', { metasala: { voice: 'Plan de obra', own: true, echoOf: sent.seq }, direct: true });
  const proposals = [add('raise_request', 'Ana', 'SQLite'), add('raise_request', 'Ana', 'Postgres')];
  add('raise', 'Nico', 'SQLite con WAL', { raise: { request: proposals[0]!.seq, edited: true } });
  add('raise', 'Nico', 'Postgres', { raise: { request: proposals[1]!.seq, edited: false } });
  add('doc_patch', 'Ana', 'Sumé el plan', { document: { version: 3, section: null } });
  add('doc_patch', 'Ana', 'Ajusté fechas', { document: { version: 4, section: 'Plan' } });
  add('message', 'Beto', 'Mirá la foto.', { attachments: [{ id: 'foto', mime: 'image/png', bytes: 1 }] });
  add('join', 'Dora', null);
  const shown = room([person, agent('Ana'), agent('Beto'), agent('Dora', { adapter: 'external' })], {
    status: 'running',
    turn: { id: 't9', agentId: 'ana', startedAt: at(0, 12) },
    asks: [{ seq: asks.seq, agentId: 'ana', text: 'Elegí la base', at: at(0, 12) }],
    lastMessageSeq: events.at(-1)!.seq,
  });
  return { events, shown, readUpTo: mine.seq };
}

const unsentHelp = 'Beto lo escribió al terminar su turno y no lo mandó. Lo publicó la app para que no se pierda.';
const unsentHelpInEnglish = "Beto wrote it at the end of its turn and didn't send it. The app posted it so it isn't lost.";
const afterYourMessage = [
  'Nico mandó a la mesa: Lo nuestro.',
  'Nico mandó la propuesta a la mesa con cambios: SQLite con WAL',
  'Nico mandó la propuesta a la mesa.',
  'Ana editó el documento · versión 3. Sumé el plan',
  'Ana editó la sección Plan · versión 4. Ajusté fechas',
  'Dora entró a la sala | Darle la palabra',
];
const afterYourMessageInEnglish = [
  'Nico sent this to the table: Lo nuestro.',
  'Nico sent the proposal to the table with changes: SQLite con WAL',
  'Nico sent the proposal to the table.',
  'Ana edited the document · version 3. Sumé el plan',
  'Ana edited the Plan section · version 4. Ajusté fechas',
  'Dora joined the room | Give it the floor',
];
const inSpanish = {
  log: 'Mensajes',
  days: ['Sábado 12 de diciembre', 'Ayer', 'Hoy'],
  news: ['Nuevo desde tu última visita'],
  folds: ['Preparación de la sala: 2 ingresos, el repo y las reglas · Ver', '3 mensajes de Ana · Ver'],
  notices: afterYourMessage,
  marks: [
    'Elegí la base.: para vos',
    `Mi respuesta.: a ciegas + ${unsentHelp} | lo publicó la app`,
    'Desde la mesa.: en la mesa + Lo escribió la persona de esa sala, según quien lo mandó. | directo',
    'Lo nuestro.: de esta sala, en la mesa + Lo escribió la persona de esa sala, según quien lo mandó. | directo',
    'SQLite: propone para la mesa',
    'Postgres: propone para la mesa',
  ],
  asks: ['Te pide: Elegí la baseResponderListo', 'Te pide: Otra cosa · Cerrado'],
  more: ['Ver todo'],
  images: ['Ver en grande | Imagen adjunta'],
  jumps: ['↑ Ir a lo nuevo', '↓ Mensajes nuevos. Ana está pensando'],
};
const inEnglish = {
  log: 'Messages',
  days: ['Saturday, December 12', 'Yesterday', 'Today'],
  news: ['New since your last visit'],
  folds: ['Room setup: 2 arrivals, the repo, and the rules · Show', '3 messages from Ana · Show'],
  notices: afterYourMessageInEnglish,
  marks: [
    'Elegí la base.: for you',
    `Mi respuesta.: blind + ${unsentHelpInEnglish} | posted by the app`,
    "Desde la mesa.: at the table + Written by that room's person, according to whoever sent it. | direct",
    "Lo nuestro.: from this room, at the table + Written by that room's person, according to whoever sent it. | direct",
    'SQLite: proposes for the table',
    'Postgres: proposes for the table',
  ],
  asks: ['Asks you: Elegí la baseReplyDone', 'Asks you: Otra cosa · Closed'],
  more: ['Show all'],
  images: ['View larger | Attached image'],
  jumps: ["↑ Go to what's new", '↓ New messages. Ana is thinking'],
};
const setup = [
  'Ana entró a la sala',
  'Beto entró a la sala. Puede leer el repo.',
  'Los agentes pueden leer el repo. | Llegó por la API local sin la clave que agrega la ventana de la app: puede haberlo hecho otro programa de la PC, como un agente. | sin la clave de la ventana',
  'Reglas: responden los mencionados. | La app estaba abierta sin su ventana, por ejemplo con npm start: no se pudo verificar desde dónde llegó. | canal sin verificar',
];
const setupInEnglish = [
  'Ana joined the room',
  'Beto joined the room. It can read the repo.',
  "Los agentes pueden leer el repo. | It came through the local API without the key that the app's window adds: another program on this PC, such as an agent, may have done it. | without the window's key",
  "Reglas: responden los mencionados. | The app was open without its window, for example with npm start: Salas couldn't verify where it came from. | unverified channel",
];

test('la charla cambia con el idioma: los días, lo nuevo, las tandas, los avisos y lo que marca cada mensaje', async (t) => {
  stopClock(t);
  network(t);
  const speak = following(t);
  // Sin medidas de verdad, se da por largo el mensaje que lo dice.
  t.mock.getter(window.Element.prototype as unknown as Element, 'scrollHeight', function (this: Element) {
    return this.textContent!.includes('largo') ? 500 : 0;
  });
  const { events, shown, readUpTo } = conversation();
  const { container } = await mount(t, chatOf(shown, events, readUpTo));
  const scroller = container.querySelector<HTMLElement>('#chat-messages')!;
  Object.defineProperty(scroller, 'scrollTop', { value: -200, configurable: true, writable: true });
  await act(async () => void scroller.dispatchEvent(new window.Event('scroll', { bubbles: true })));
  assert.deepEqual(said(container), inSpanish);

  await speak('en');
  assert.deepEqual(said(container), inEnglish);

  for (const fold of container.querySelectorAll('.fold-line button')) await press(fold);
  await press(container.querySelector('.fold-toggle')!);
  await press(container.querySelector('.attached-image')!);
  const opened = said(container);
  assert.deepEqual(opened, { ...inEnglish, folds: [], notices: [...setupInEnglish, ...afterYourMessageInEnglish], more: ['Show less'], images: ['Make smaller | Attached image'] });

  await speak('es');
  assert.deepEqual(said(container), { ...inSpanish, folds: [], notices: [...setup, ...afterYourMessage], more: ['Ver menos'], images: ['Achicar | Imagen adjunta'] });
});

test('varios pases seguidos se juntan en un aviso que cambia con el idioma y con cada pase que llega, y uno solo queda como está en el registro', async (t) => {
  stopClock(t);
  network(t);
  const speak = following(t);
  const { events, add } = log();
  add('message', 'Nico', '@Beto mirá', { called: ['beto'] });
  add('turn_end', 'Beto', passNote('Beto'));
  const mine = add('message', 'Nico', '@Ana e @Inés miren', { called: ['ana', 'inés'] });
  add('turn_end', 'Ana', passNote('Ana'));
  add('turn_end', 'Inés', 'Inés passed: nothing to add.', { notice: { code: 'turn_passed', name: 'Inés' } });
  const shown = room([person, agent('Beto'), agent('Ana'), agent('Inés')], { lastMessageSeq: mine.seq });
  let arrive!: (events: RoomEvent[]) => void;
  function Shown() {
    const [now, setNow] = useState(events.slice());
    arrive = setNow;
    return chatOf(shown, now);
  }
  const { container } = await mount(t, createElement(Shown));
  const alone = passNote('Beto');
  assert.deepEqual(said(container).notices, [alone, 'Ana e Inés pasaron: no tienen nada que agregar.']);

  await speak('en');
  assert.deepEqual(said(container).notices, [alone, 'Ana and Inés passed: nothing to add.']);

  add('turn_end', 'Beto', passNote('Beto'));
  await act(async () => arrive(events.slice()));
  assert.deepEqual(said(container).notices, [alone, 'Ana, Inés, and Beto passed: nothing to add.']);

  await speak('es');
  assert.deepEqual(said(container).notices, [alone, 'Ana, Inés y Beto pasaron: no tienen nada que agregar.']);
});

function turns() {
  const { events, add } = log();
  add('message', 'Nico', '@Beto y @Ana arreglen', { called: ['beto', 'ana'] });
  const first = { id: 't1', agentId: 'beto' };
  add('turn_start', 'system', null, { turn: first });
  add('commit_request', 'Beto', 'Beto propuso commitear los cambios con este mensaje:\n\nfix(cache): vence a la hora', { turn: first });
  add('run_request', 'Beto', 'Beto pidió correr “npm test”: ver que pase', { turn: first });
  add('message', 'Beto', 'Listo.', { turn: first });
  add('turn_end', 'system', null, { turn: first, repoFiles: ['src/cache.ts', 'test/cache.test.ts'], repoChanged: ['src/cache.ts'] });
  const second = { id: 't2', agentId: 'ana' };
  add('turn_start', 'system', null, { turn: second });
  add('message', 'Ana', 'Miro el plan.', { turn: second });
  add('pause', 'Nico', 'La sala quedó en pausa.');
  add('turn_end', 'system', null, { turn: second, repoFiles: ['docs/plan.md'] });
  // Quien lo hizo ya no está en la sala, y de su turno solo quedó el cierre.
  add('turn_end', 'system', null, { turn: { id: 't0', agentId: 'ciro' }, repoChanged: ['a.ts', 'b.ts'] });
  const failed = { id: 't3', agentId: 'beto' };
  add('turn_start', 'system', null, { turn: failed });
  add('error', 'Beto', 'Beto no pudo responder: sin conexión.', { turn: failed });
  return events;
}

const receiptsOf = (container: Element) => [...container.querySelectorAll('.receipt')].map(read);
const errorsOf = (container: Element) => [...container.querySelectorAll('.turn-error')].map(read);
const done = 'leyó 2 archivos | cambió 1 archivo en la copia | propuso un commit | pidió correr un comando';
const doneInEnglish = 'read 2 files | changed 1 file in the copy | proposed a commit | asked to run a command';
const closed = (show: string, ...receipts: string[][]) => receipts.map(([label, ...line]) => [label, show, ...line].join(' | '));
const receipts = [
  ['En este turno: leyó 2 archivos, cambió 1 archivo en la copia, propuso un commit y pidió correr un comando', 'En este turno', done],
  ['Ana, en este turno: leyó 1 archivo', 'Ana, en este turno', 'leyó 1 archivo'],
  ['Un agente, en este turno: cambió 2 archivos en la copia', 'Un agente, en este turno', 'cambió 2 archivos en la copia'],
] as const;
const receiptsInEnglish = [
  ['In this turn: read 2 files, changed 1 file in the copy, proposed a commit, and asked to run a command', 'In this turn', doneInEnglish],
  ['Ana, in this turn: read 1 file', 'Ana, in this turn', 'read 1 file'],
  ['An agent, in this turn: changed 2 files in the copy', 'An agent, in this turn', 'changed 2 files in the copy'],
] as const;
const details = [
  'Leyó | src/cache.ts | test/cache.test.ts | Cambió en la copia | src/cache.ts | Mensaje de commit que propuso | fix(cache): vence a la hora | Comando que pidió | Beto pidió correr “npm test”: ver que pase',
  'Leyó | docs/plan.md',
  'Cambió en la copia | a.ts | b.ts',
];
const detailsInEnglish = [
  'Read | src/cache.ts | test/cache.test.ts | Changed in the copy | src/cache.ts | Commit message it proposed | fix(cache): vence a la hora | Command it asked to run | Beto pidió correr “npm test”: ver que pase',
  'Read | docs/plan.md',
  'Changed in the copy | a.ts | b.ts',
];
const open = (hide: string, lines: readonly (readonly string[])[], inside: string[]) => closed(hide, ...lines.map((line) => [...line])).map((line, index) => `${line} | ${inside[index]}`);

test('el recibo de un turno y el error que se reintenta cambian con el idioma', async (t) => {
  stopClock(t);
  const calls = network(t, null, { message: 'La sala está frenada. Escribí algo para que sigan.', code: 'room_stopped' });
  const speak = following(t);
  const events = turns();
  const { container } = await mount(t, chatOf(room([person, agent('Ana'), agent('Beto')], { lastMessageSeq: events.at(-1)!.seq }), events));
  assert.deepEqual(receiptsOf(container), closed('Ver qué archivos fueron y qué pidió', ...receipts.map((line) => [...line])));
  assert.deepEqual(errorsOf(container), ['Beto no pudo responder: sin conexión. | Reintentar']);

  await speak('en');
  assert.deepEqual(receiptsOf(container), closed('See which files and what it requested', ...receiptsInEnglish.map((line) => [...line])));
  assert.deepEqual(errorsOf(container), ['Beto no pudo responder: sin conexión. | Retry']);

  for (const line of container.querySelectorAll('.receipt-line')) await press(line);
  await press(container.querySelector('.turn-error button')!);
  assert.deepEqual(calls, ['POST /api/rooms/plan/turns/t3/retry']);
  assert.deepEqual(receiptsOf(container), open('Hide the details', receiptsInEnglish, detailsInEnglish));
  assert.deepEqual(errorsOf(container), ['Beto no pudo responder: sin conexión. | Retry | The room is stopped. Write a message so the agents can keep going.']);

  await speak('es');
  assert.deepEqual(receiptsOf(container), open('Ocultar el detalle', receipts, details));
  assert.deepEqual(errorsOf(container), ['Beto no pudo responder: sin conexión. | Reintentar | La sala está frenada. Escribí algo para que sigan.']);
});

const mesa = ({ problem = null, ...status }: Partial<MetasalaStatus> = {}): MetasalaStatus => ({ role: 'host', connected: problem === null, problem, outlet: null, voices: [], ...status });
const linked = (events: RoomEvent[], fields: Partial<Room> = {}) =>
  room([person, agent('Ana'), agent('Mesa', { adapter: 'external', guest: true, convenes: true })], {
    linkedSince: 0, lastMessageSeq: events.at(-1)?.seq ?? 0, ...fields,
  });
const tabs = (container: Element) => [
  container.querySelector('.tab-list')!.getAttribute('aria-label'),
  ...tabsOf(container).map((tab) => tab.textContent),
  ...textsOf(container, '.chat-tabs > button'),
];
const attach = (total: number) =>
  act(() => changeUnsent('plan', () => ({ images: Array.from({ length: total }, (_, each) => ({ key: `${each}`, preview: 'data:,', id: `${each}` })) })));
const atMesa = (container: Element) => ({ tabs: tabs(container), offline: textsOf(container, '.offline'), ...said(container) });

test('con una mesa, las pestañas y lo que se ve en ella cambian con el idioma', async (t) => {
  stopClock(t);
  network(t, mesa({ problem: refusal(502, 'metasala_unreachable').problem }));
  const speak = following(t);
  const { events, add } = log();
  add('message', 'Nico', 'hola');
  const proposals = [add('raise_request', 'Ana', 'Propongo SQLite'), add('raise_request', 'Ana', 'O Postgres')];
  const sent = add('raise', 'Nico', 'Vamos con SQLite', { raise: { request: null, edited: false } });
  add('message', 'Mesa', 'Vamos con SQLite', { metasala: { voice: 'Plan de obra', own: true, echoOf: sent.seq }, direct: true });
  add('message', 'Mesa', 'De acuerdo.', { metasala: { voice: 'Sala de Bea', own: false, echoOf: null } });
  add('raise', 'Nico', '¿Quién lo instala?', { raise: { request: null, edited: false } });
  localStorage.setItem('borrador:plan', 'a medio escribir');
  t.after(() => localStorage.clear());
  const raises = proposals.map(({ seq, body }) => ({ seq, agentId: 'ana', text: body!, at: at(0, 12) }));
  const { container } = await mount(t, chatOf(linked(events, { raises }), events, 0));
  await settled();
  assert.deepEqual(tabs(container), ['Conversaciones de la sala', 'Sala', 'Mesa · Nuevo · 2 propuestas']);
  await speak('en');
  assert.deepEqual(tabs(container), ["This room's conversations", 'Room', 'Table · New · 2 proposals']);

  await press(tabsOf(container)[1]!);
  const shared = { days: ['Today'], folds: [], asks: [], more: [], images: [] };
  assert.deepEqual(atMesa(container), {
    ...shared,
    tabs: ["This room's conversations", 'Room · Draft', 'Table', 'Invite another room'],
    offline: ["No connection to the table. Couldn't reach the PC that hosts the table. It may be turned off, or its address may have changed."],
    log: 'Messages',
    news: ['New since your last visit'],
    notices: ['Waiting for this to reach the table: ¿Quién lo instala?'],
    marks: ['Propongo SQLite: proposes for the table', 'O Postgres: proposes for the table', "Vamos con SQLite: from this room + Written by that room's person, according to whoever sent it. | direct"],
    jumps: ["↑ Go to what's new"],
  });

  await speak('es');
  assert.deepEqual(atMesa(container), {
    ...shared,
    days: ['Hoy'],
    tabs: ['Conversaciones de la sala', 'Sala · Borrador', 'Mesa', 'Invitar a otra sala'],
    offline: ['Sin conexión con la mesa. No se pudo llegar a la PC que guarda la mesa. Puede estar apagada o haber cambiado de dirección.'],
    log: 'Mensajes',
    news: ['Nuevo desde tu última visita'],
    notices: ['Esperando que llegue a la mesa: ¿Quién lo instala?'],
    marks: ['Propongo SQLite: propone para la mesa', 'O Postgres: propone para la mesa', 'Vamos con SQLite: de esta sala + Lo escribió la persona de esa sala, según quien lo mandó. | directo'],
    jumps: ['↑ Ir a lo nuevo'],
  });
});

test('desde Mesa, la pestaña Sala dice que quedó un borrador aunque sea solo una imagen', async (t) => {
  network(t, mesa());
  t.after(() => attach(0));
  const { container } = await mount(t, chatOf(linked([]), []));
  await settled();
  await press(tabsOf(container)[1]!);
  assert.equal(tabsOf(container)[0]!.textContent, 'Sala');
  await attach(1);
  assert.equal(tabsOf(container)[0]!.textContent, 'Sala · Borrador');
});

test('el cartel de la mesa dice su problema en el idioma de la pantalla, y lo que explica otra PC, como vino', async (t) => {
  const speak = following(t);
  const offlineFor = async (problem: MetasalaStatus['problem']) => {
    t.mock.restoreAll();
    network(t, mesa({ role: 'member', problem }));
    const { container, unmount } = await mount(t, chatOf(linked([]), []));
    await settled();
    await press(tabsOf(container)[1]!);
    const shown = () => [...container.querySelectorAll('.offline')].map(({ outerHTML }) => outerHTML);
    const spanish = shown();
    await speak('en');
    const english = shown();
    await speak('es');
    await unmount();
    return [spanish, english];
  };
  const cartel = (text: string) => [`<div class="offline" role="status">${text}</div>`];
  assert.deepEqual(await offlineFor(refusal(409, 'metasala_lower_waiting', { reason: refusal(409, 'post_paused') }).problem), [
    cartel('Sin conexión con la mesa. Lo que baja está esperando: La sala está en pausa: no se publicó. Podés seguir leyendo.'),
    cartel("No connection to the table. Messages from the table are waiting. The room is paused: the message wasn't posted. You can keep reading."),
  ]);
  const said = 'Esa sala no recibe a nadie más.';
  assert.deepEqual(await offlineFor(relayed(502, said).problem), [cartel(`Sin conexión con la mesa. ${said}`), cartel(`No connection to the table. ${said}`)]);
  const waiting = `Lo que baja está esperando: ${said}`;
  assert.deepEqual(await offlineFor(refusal(409, 'metasala_lower_waiting', { reason: relayed(409, said) }).problem), [
    cartel(`Sin conexión con la mesa. ${waiting}`),
    cartel(`No connection to the table. ${waiting}`),
  ]);
  assert.deepEqual(await offlineFor({ message: '' }), [[], []]);
  assert.deepEqual(await offlineFor(null), [[], []]);
});

test('una mesa donde todavía no se dijo nada lo cuenta en los dos idiomas, y a quien la creó le dice cómo empezar', async (t) => {
  const speak = following(t);
  const emptyFor = async (status: MetasalaStatus, raises: Room['raises'] = []) => {
    t.mock.restoreAll();
    network(t, status);
    const { container, unmount } = await mount(t, chatOf(linked([], { raises }), []));
    await settled();
    await press(tabsOf(container)[1]!);
    const spanish = [...said(container).notices, ...tabs(container).slice(1)];
    await speak('en');
    const english = [...said(container).notices, ...tabs(container).slice(1)];
    await speak('es');
    await unmount();
    return [spanish, english];
  };
  assert.deepEqual(await emptyFor(mesa({ role: 'member' })), [
    ['Todavía no se dijo nada en la mesa.', 'Sala', 'Mesa'],
    ['Nothing has been said at the table yet.', 'Room', 'Table'],
  ]);
  assert.deepEqual(await emptyFor(mesa(), [{ seq: 9, agentId: 'ana', text: 'Propongo SQLite', at: at(0, 12) }]), [
    ['Todavía no se dijo nada en la mesa. Invitá a otra sala para empezar.', 'Sala', 'Mesa', 'Invitar a otra sala'],
    ['Nothing has been said at the table yet. Invite another room to get started.', 'Room', 'Table', 'Invite another room'],
  ]);
});

test('una sala sin agentes invita a sumar uno, en los dos idiomas', async (t) => {
  network(t);
  const speak = following(t);
  const { container } = await mount(t, chatOf(room([person]), []));
  const invitation = () => readable(container.querySelector('.no-agents')!);
  assert.deepEqual(invitation(), ['Esta sala todavía no tiene agentes', 'Sumá uno para que te responda. Lo despierta la app cuando le escribís.', 'Sumar agente']);
  await speak('en');
  assert.deepEqual(invitation(), ['This room has no agents yet', 'Add one so it can answer you. The app wakes it when you write to it.', 'Add agent']);
});

test('en una sala archivada se lee la charla y, en lugar de escribir, se la restaura', async (t) => {
  const calls = network(t, null, { message: 'x', code: 'room_not_found', values: { rooms: '' } });
  const speak = following(t);
  const { events, add } = log();
  add('message', 'Nico', 'Hola');
  add('join', 'Ana', null);
  let change = (_fields: Partial<Room>) => {};
  function Shown() {
    const [shown, setShown] = useState(room([person, agent('Ana', { adapter: 'external' })], { archived: true, status: 'stopped', lastMessageSeq: 1 }));
    change = (fields) => setShown((current) => ({ ...current, ...fields }));
    return chatOf(shown, events);
  }
  const { container } = await mount(t, createElement(Shown));
  const bar = () => container.querySelector('.archived');
  const writable = () => [...container.querySelectorAll('.composer, .now, .notice button, .no-agents')].length;
  assert.deepEqual([read(bar()!), writable()], ['Esta sala está archivada. | Restaurar', 0]);
  assert.equal(textsOf(container, '.message-body').join(), 'Hola');
  await speak('en');
  assert.equal(read(bar()!), 'This room is archived. | Restore');
  await speak('es');
  await press(bar()!.querySelector('button')!);
  assert.deepEqual(calls, ['POST /api/rooms/plan/restore']);
  assert.ok(bar()!.querySelector('.error'));

  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  await press(bar()!.querySelector('button')!);
  await act(async () => change({ archived: undefined as never }));
  assert.ok(!bar());
  assert.equal(document.activeElement?.id, 'message');
});

test('si restauran la sala desde otra ventana, el foco se queda donde está, aunque antes haya fallado al restaurarla desde acá', async (t) => {
  network(t, null, { message: 'x', code: 'room_not_found', values: { rooms: '' } });
  const { events, add } = log();
  add('message', 'Nico', 'Hola');
  let change = (_fields: Partial<Room>) => {};
  function Shown() {
    const [shown, setShown] = useState(room([person, agent('Ana')], { lastMessageSeq: 1 }));
    change = (fields) => setShown((current) => ({ ...current, ...fields }));
    return chatOf(shown, events);
  }
  const { container } = await mount(t, createElement(Shown));
  assert.equal(document.activeElement?.id, 'message');
  await act(async () => change({ archived: true, status: 'stopped' }));
  await press(container.querySelector('.archived button')!);
  assert.ok(container.querySelector('.archived .error'));
  await openSearch();
  const field = container.querySelector<HTMLInputElement>('.room-search input')!;
  assert.ok(document.activeElement === field);

  await act(async () => change({ archived: undefined as never }));
  assert.ok(container.querySelector('#message'));
  assert.ok(document.activeElement === field);
});

test('mientras se busca, el renglón que reemplaza al campo dice qué quedó sin mandar, y tocarlo vuelve a escribir', async (t) => {
  network(t);
  const speak = following(t);
  t.after(() => localStorage.clear());
  localStorage.setItem('borrador:plan', 'Sigo después');
  const { events, add } = log();
  add('message', 'Nico', 'Hola');
  const { container } = await mount(t, chatOf(room([person, agent('Ana')], { lastMessageSeq: 1 }), events));
  const folded = () => container.querySelector('.composer-folded');
  t.after(() => attach(0));
  assert.equal(folded(), null);

  await openSearch();
  assert.deepEqual(readable(folded()!), ['Borrador', 'Esc', 'vuelve a escribir']);
  await attach(1);
  assert.deepEqual(readable(folded()!), ['Borrador · 1 imagen', 'Esc', 'vuelve a escribir']);
  await speak('en');
  assert.deepEqual(readable(folded()!), ['Draft · 1 image', 'Esc', 'goes back to writing']);
  await attach(2);
  assert.deepEqual(readable(folded()!), ['Draft · 2 images', 'Esc', 'goes back to writing']);
  await speak('es');

  await press(folded()!);
  const field = container.querySelector<HTMLTextAreaElement>('#message')!;
  assert.deepEqual([folded(), container.querySelector('.room-search'), field.value], [null, null, 'Sigo después']);
  assert.ok(document.activeElement === field);
  await attach(0);
  await typeInto(field, '');
  await openSearch();
  assert.deepEqual(readable(folded()!), ['Esc', 'vuelve a escribir']);
});

test('con el buscador abierto, cambiar el idioma vuelve a leer los mensajes', async (t) => {
  stopClock(t);
  network(t);
  const speak = following(t);
  const { events, shown, readUpTo } = conversation();
  const { container } = await mount(t, chatOf(shown, events, readUpTo));
  await openSearch();
  const field = container.querySelector<HTMLInputElement>('.room-search input')!;
  const count = () => container.querySelector('.search-count')!.textContent;

  await typeInto(field, 'te pide');
  await settled();
  assert.equal(count(), '2 de 2');
  await speak('en');
  assert.equal(count(), 'No matches in this room.');

  await typeInto(field, 'asks you');
  await settled();
  assert.equal(count(), '2 of 2');
  await speak('es');
  assert.equal(count(), 'No aparece en esta sala.');
  assert.equal(document.activeElement, field);
  assert.equal(field.value, 'asks you');
});
