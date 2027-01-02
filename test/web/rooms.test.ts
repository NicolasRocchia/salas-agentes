import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, createRef, useState } from 'react';
import type { Room } from '../../src/shared/types.ts';
import { following, mount, readable, settled, typeInto, web } from './mount.ts';

const { AllArchived } = await web<typeof import('../../src/web/AllArchived.tsx')>('AllArchived.tsx');
const { RoomList } = await web<typeof import('../../src/web/RoomList.tsx')>('RoomList.tsx');
const { GoToRoom } = await web<typeof import('../../src/web/GoToRoom.tsx')>('GoToRoom.tsx');
const { YourTurnBar } = await web<typeof import('../../src/web/YourTurnBar.tsx')>('YourTurnBar.tsx');
type RoomListHandle = import('../../src/web/RoomList.tsx').RoomListHandle;

const person = { id: 'human', name: 'Vos', adapter: 'human' };
const ana = { id: 'ana', name: 'Ana', adapter: 'claude-code' };
const beto = { id: 'beto', name: 'Beto', adapter: 'codex' };
const ask = (seq: number) => ({ seq, agentId: 'ana', text: '¿Sigo con el plan?', at: '2026-12-19T12:00:00.000Z' });

const room = (name: string, fields: object = {}) =>
  ({
    id: name.toLowerCase(),
    name,
    status: 'idle',
    paused: false,
    turn: null,
    run: null,
    asks: [],
    raises: [],
    participants: [person],
    pendingChanges: 0,
    editor: null,
    lastMessageSeq: 0,
    lastMentionSeq: 0,
    ...fields,
  }) as unknown as Room;

const rooms = [
  room('Plan', { participants: [person, ana], turn: { id: 't', agentId: 'ana', startedAt: '2026-12-19T12:00:00.000Z' } }),
  room('Diseño', { participants: [person, ana, beto], paused: true }),
  room('Notas', { status: 'limit' }),
  room('Archivo', { participants: [person, ana], status: 'stopped' }),
  room('Pedidos', { participants: [person, ana], asks: [ask(1), ask(2)], pendingChanges: 3, run: { id: 'r', state: 'pending', requesterName: 'Ana' } }),
];
const unread = { diseño: 'mention', notas: 'new' } as const;

// Devuelve los pedidos que se hicieron: comprobarlos acá adentro no serviría, porque la pantalla toma un pedido rechazado como una falla más.
function network(t: TestContext, latest: string | null = null) {
  const calls: string[] = [];
  const answers: Record<string, () => Response> = {
    'GET /api/me': () => Response.json({ name: 'Ada' }),
    'GET /api/update': () => Response.json({ latest }),
    'POST /api/rooms': () => Response.json(null, { status: 500 }),
  };
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    const call = `${method} ${url}`;
    calls.push(body ? `${call} ${body}` : call);
    return answers[call]?.() ?? Response.json(null, { status: 404 });
  });
  return calls;
}

const archive: [string, string] = ['Detiene la sala y la saca de la lista. No borra nada.', 'Archivar'];
const archiveInEnglish: [string, string] = ['Stops the room and takes it off the list. Nothing is deleted.', 'Archive'];
const row = (name: string, line: string[], more: string, options: string, rename: string, archive: [help: string, text: string]) => [name, ...line, more, options, '⋯', rename, ...archive];

test('la lista de salas cambia de idioma con sus estados, lo que te espera, la versión nueva y tu nombre', async (t) => {
  const calls = network(t, '9.9.9');
  const speak = following(t);
  const { container } = await mount(
    t,
    createElement(RoomList, { className: '', inert: false, rooms, archived: [], activeId: 'plan', unread, disabled: false, onSelect() {}, onCreated() {}, onNextTurn() {} }),
  );
  await settled();
  assert.deepEqual(calls.sort(), ['GET /api/me', 'GET /api/update']);

  const inSpanish = [
    ...['Salas', '127.0.0.1', 'Salas', 'Nueva sala', 'Nueva'],
    ...['Abre la próxima sala que te espera. Ctrl+J', 'Te toca en 1 sala', 'Ctrl', 'J'],
    ...row('Plan', ['En curso.', 'Ana y vos'], 'Opciones de Plan', 'Opciones', 'Cambiar nombre', archive),
    ...row('Diseño', ['En pausa.', 'Ana, Beto y vos', 'Te escribieron'], 'Opciones de Diseño', 'Opciones', 'Cambiar nombre', archive),
    ...row('Notas', ['En el tope.', 'Solo vos', 'Nuevo'], 'Opciones de Notas', 'Opciones', 'Cambiar nombre', archive),
    ...row('Archivo', ['Detenida.', 'Ana y vos'], 'Opciones de Archivo', 'Opciones', 'Cambiar nombre', archive),
    ...row('Pedidos', ['Ana y vos', 'Te toca a vos: 1\u00a0permiso · 2\u00a0pedidos · 3\u00a0archivos'], 'Opciones de Pedidos', 'Opciones', 'Cambiar nombre', archive),
    ...['Hay una versión nueva:', '9.9.9', '.', 'Descargar', 'Se abre en tu navegador. Para instalarla vas a tener que cerrar Salas. Tus salas se conservan.'],
    ...['Cambiar tu nombre', 'Tu nombre:', 'Ada', 'Powered by', 'Pelatech'],
  ];
  // El inventario no mira los espacios entre un texto y el que sigue: se comparan aparte.
  const lines = () => ['.room .muted', '.update-notice p', '.your-name', '.sidebar-foot > p'].map((selector) => container.querySelector(selector)!.textContent);
  assert.deepEqual(readable(container), inSpanish);
  assert.deepEqual(lines(), ['En curso. Ana y vos', 'Hay una versión nueva: 9.9.9. Descargar', 'Tu nombre: Ada', 'Powered by Pelatech']);

  await speak('en');
  assert.deepEqual(readable(container), [
    ...['Rooms', '127.0.0.1', 'Rooms', 'New room', 'New'],
    ...['Opens the next room waiting for you. Ctrl+J', 'Your turn in 1 room', 'Ctrl', 'J'],
    ...row('Plan', ['Working.', 'Ana and you'], 'Options for Plan', 'Options', 'Rename', archiveInEnglish),
    ...row('Diseño', ['Paused.', 'Ana, Beto, and you', 'Message for you'], 'Options for Diseño', 'Options', 'Rename', archiveInEnglish),
    ...row('Notas', ['At the cap.', 'Only you', 'New'], 'Options for Notas', 'Options', 'Rename', archiveInEnglish),
    ...row('Archivo', ['Stopped.', 'Ana and you'], 'Options for Archivo', 'Options', 'Rename', archiveInEnglish),
    ...row('Pedidos', ['Ana and you', 'Your turn: 1\u00a0approval · 2\u00a0requests · 3\u00a0files'], 'Options for Pedidos', 'Options', 'Rename', archiveInEnglish),
    ...["There's a new version:", '9.9.9', '.', 'Download', "It opens in your browser. To install it, you'll have to close Salas. Your rooms will be kept."],
    ...['Change your name', 'Your name:', 'Ada', 'Powered by', 'Pelatech'],
  ]);
  assert.deepEqual(lines(), ['Working. Ana and you', "There's a new version: 9.9.9. Download", 'Your name: Ada', 'Powered by Pelatech']);

  await speak('es');
  assert.deepEqual(readable(container), inSpanish);
});

test('archivar pasa la sala a Archivadas y restaurar la devuelve, con el foco en ella', async (t) => {
  const moving = room('Plan', { queue: [], participants: [person, ana], turn: { id: 't', agentId: 'ana', startedAt: '2026-12-19T12:00:00.000Z' } });
  const speak = following(t);
  const calls: string[] = [];
  let change: (id: string, archived: boolean) => void;
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body = '' }: { method?: string; body?: string } = {}) => {
    const [, id, action] = /^\/api\/rooms\/(.+)\/(archive|restore)$/.exec(url) ?? [];
    if (!id) return Response.json(null, { status: 404 });
    calls.push(`${method} ${url} ${body}`);
    if (id === 'mesa') return Response.json({ message: 'x', code: 'archive_in_metasala' }, { status: 409 });
    change(id, action === 'archive');
    return Response.json({});
  });
  function List() {
    const [rooms, setRooms] = useState([moving, room('Notas', { queue: [] }), room('Mesa', { queue: [] })]);
    change = (id, archived) => setRooms((current) => current.map((one) => (one.id === id ? ({ ...one, archived, turn: null } as unknown as Room) : one)));
    const [archived, listed] = [rooms.filter((one) => one.archived), rooms.filter((one) => !one.archived)];
    return createElement(RoomList, { className: '', inert: false, rooms: listed, archived, activeId: 'plan', unread: {}, disabled: false, onSelect() {}, onCreated() {}, onNextTurn: null });
  }
  const { container } = await mount(t, createElement(List));
  await settled();
  const press = (button: Element | null) => act(async () => (button as HTMLButtonElement).click());
  const menuOf = (id: string) => [...container.querySelectorAll(`#room-menu-${id} button`)];
  const named = (id: string) => menuOf(id).map((button) => button.textContent);
  const names = (root: string) => [...container.querySelectorAll(`${root} > .room-row .room-name`)].map((name) => name.textContent);
  const more = () => container.querySelector('.archived-rooms > button');

  assert.ok(!more());
  assert.deepEqual(named('plan'), ['Cambiar nombre', 'Archivar']);
  await press(menuOf('plan')[1]!);
  assert.deepEqual([calls, named('plan')[1]], [[], 'Cortar lo que está en curso y archivar']);
  await speak('en');
  assert.equal(named('plan')[1], "Stop what's running and archive");
  await speak('es');
  await press(menuOf('plan')[1]!);
  await press(menuOf('notas')[1]!);
  assert.deepEqual(calls.splice(0), ['POST /api/rooms/plan/archive {"cuts":true}', 'POST /api/rooms/notas/archive {"cuts":false}']);
  assert.deepEqual([names('.room-list'), names('.archived-rooms > ul')], [['Mesa'], []]);
  assert.deepEqual([more()!.textContent, more()!.getAttribute('aria-expanded')], ['Archivadas (2)', 'false']);

  await press(more());
  assert.deepEqual([names('.archived-rooms > ul'), more()!.getAttribute('aria-expanded')], [['Plan', 'Notas'], 'true']);
  assert.deepEqual(named('plan'), ['Restaurar']);
  (document.activeElement as HTMLElement | null)?.blur();
  await press(menuOf('plan')[0]!);
  assert.deepEqual(calls.splice(0), ['POST /api/rooms/plan/restore {}']);
  assert.deepEqual([names('.room-list'), names('.archived-rooms > ul')], [['Plan', 'Mesa'], ['Notas']]);
  assert.equal(document.activeElement?.id, 'room-plan');

  await press(menuOf('mesa')[1]!);
  assert.equal(container.querySelector('.room-row .error')!.textContent, 'Esta sala pertenece a una mesa. Para archivarla, salí antes de la mesa.');
  assert.deepEqual(names('.room-list'), ['Plan', 'Mesa']);
});

test('una sala con algo sin mandar lleva «Borrador» en la lista y al ir a una sala, salvo la que está a la vista y las archivadas', async (t) => {
  network(t);
  const speak = following(t);
  t.after(() => localStorage.clear());
  const write = (id: string, text: string) => localStorage.setItem(`borrador:${id}`, text);
  for (const id of ['plan', 'diseño', 'vieja']) write(id, 'Sigo después');
  write('notas', '   ');
  localStorage.setItem('borrador-mesa:pedidos', JSON.stringify({ since: 7, text: 'Para la mesa' }));
  const linked = (since: number) => rooms.map((each) => (each.id === 'pedidos' ? { ...each, linkedSince: since } : each));
  const list = (since: number) =>
    createElement(RoomList, {
      className: '', inert: false, rooms: linked(since), archived: [room('Vieja', { archived: true })], activeId: 'plan', unread: {}, disabled: false, onSelect() {}, onCreated() {}, onNextTurn: null,
    });
  const names = (container: Element) => [...container.querySelectorAll('.room-name')].map(({ textContent }) => textContent);

  const { container, unmount } = await mount(t, list(7));
  await act(async () => container.querySelector<HTMLButtonElement>('.archived-rooms > button')!.click());
  assert.deepEqual(names(container), ['Plan', 'Diseño · Borrador', 'Notas', 'Archivo', 'Pedidos · Borrador', 'Vieja']);
  await speak('en');
  assert.deepEqual(names(container), ['Plan', 'Diseño · Draft', 'Notas', 'Archivo', 'Pedidos · Draft', 'Vieja']);
  await speak('es');
  await unmount();

  // Lo escrito para una mesa de la que ya se salió no cuenta.
  const after = (await mount(t, list(9))).container;
  assert.deepEqual(names(after), ['Plan', 'Diseño · Borrador', 'Notas', 'Archivo', 'Pedidos']);

  const going = (await mount(t, createElement(GoToRoom, { rooms: linked(7), activeId: 'plan', unread: {}, onPick() {}, onClose() {} }))).container;
  const options = [...going.querySelectorAll('.room-options li > span:first-child')].map(({ textContent }) => textContent);
  assert.deepEqual(options.toSorted(), ['Archivo', 'Diseño · Borrador', 'Notas', 'Pedidos · Borrador', 'Plan (esta sala)']);
});

test('con todas las salas archivadas, la pantalla lo dice en su idioma y lleva a las archivadas o a crear otra', async (t) => {
  network(t);
  const speak = following(t);
  const pressed: string[] = [];
  const screen = (count: number) => createElement(AllArchived, { count, onShow: () => void pressed.push('ver'), onCreate: () => void pressed.push('crear') });
  const { container } = await mount(t, screen(3));
  assert.deepEqual(readable(container), ['No tenés salas abiertas', 'Tus 3 salas están archivadas. Restaurá una para seguir donde estaba, o creá otra.', 'Ver archivadas', 'Crear otra sala']);
  await speak('en');
  assert.deepEqual(readable(container), ['You have no open rooms', 'Your 3 rooms are archived. Restore one to pick up where you left off, or create another.', 'View archived rooms', 'Create another room']);
  for (const button of container.querySelectorAll('button')) await act(async () => button.click());
  assert.deepEqual(pressed, ['ver', 'crear']);
  const single = (await mount(t, screen(1))).container;
  assert.equal(single.querySelector('p')!.textContent, 'Your only room is archived. Restore it to pick up where you left off, or create another.');
  await speak('es');
  assert.equal(single.querySelector('p')!.textContent, 'Tu única sala está archivada. Restaurala para seguir donde estaba, o creá otra.');

  const ref = createRef<RoomListHandle>();
  const list = (
    await mount(t, createElement(RoomList, { ref, className: '', inert: false, rooms: [], archived: [room('Vieja', { archived: true })], activeId: undefined, unread: {}, disabled: false, onSelect() {}, onCreated() {}, onNextTurn: null }))
  ).container;
  const shown = () => [list.querySelector('.archived-rooms .room-name')?.textContent ?? null, list.querySelector('#room-name') !== null];
  assert.deepEqual(shown(), [null, false]);
  await act(() => ref.current!.showArchived());
  assert.deepEqual(shown(), ['Vieja', false]);
  await act(() => ref.current!.startRoom());
  assert.deepEqual(shown(), ['Vieja', true]);
});

test('los formularios de la lista cambian de idioma sin perder lo escrito', async (t) => {
  const calls = network(t);
  const speak = following(t);
  const { container } = await mount(
    t,
    createElement(RoomList, { className: '', inert: false, rooms: [room('Plan')], archived: [], activeId: 'plan', unread: {}, disabled: false, onSelect() {}, onCreated() {}, onNextTurn: null }),
  );
  await settled();
  const field = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!;
  const press = (selector: string) => act(() => container.querySelector<HTMLButtonElement>(selector)!.click());
  const forms = () => ['.new-room-form', '.room-list .name-form', '.sidebar-foot .name-form'].map((selector) => readable(container.querySelector(selector)!));
  const drafts = () => ['room-name', 'room-name-plan', 'your-name'].map((id) => field(id).value);

  await press('.sidebar-title button');
  await typeInto(field('room-name'), 'Sala nueva');
  await press('.new-room-form .primary');
  await settled();
  assert.deepEqual(calls.filter((call) => call.startsWith('POST')), ['POST /api/rooms {"name":"Sala nueva"}']);
  await press('.room-menu button');
  await typeInto(field('room-name-plan'), 'Plan B');
  await press('.your-name');
  await typeInto(field('your-name'), 'Ada Byron');

  const inSpanish = [
    ['Nombre de la sala', 'No se pudo crear la sala. Probá de nuevo.', 'Crear', 'Cancelar'],
    ['Nombre de la sala', 'Guardar', 'Cancelar'],
    ['Tu nombre en las salas. Los agentes te mencionan con @ y este nombre.', 'Guardar', 'Cancelar'],
  ];
  assert.deepEqual(forms(), inSpanish);

  await speak('en');
  assert.deepEqual(forms(), [
    ['Room name', "The room couldn't be created. Try again.", 'Create', 'Cancel'],
    ['Room name', 'Save', 'Cancel'],
    ['Your name in the rooms. Agents mention you with @ and this name.', 'Save', 'Cancel'],
  ]);
  assert.deepEqual(drafts(), ['Sala nueva', 'Plan B', 'Ada Byron']);

  await speak('es');
  assert.deepEqual(forms(), inSpanish);
  assert.deepEqual(drafts(), ['Sala nueva', 'Plan B', 'Ada Byron']);
});

test('«Ir a una sala» cambia de idioma con la búsqueda escrita', async (t) => {
  const speak = following(t);
  const { container } = await mount(t, createElement(GoToRoom, { rooms, activeId: 'plan', unread, onPick() {}, onClose() {} }));
  const field = container.querySelector<HTMLInputElement>('input')!;
  const found = () => container.querySelector('[role="status"]')!.textContent;

  assert.deepEqual(readable(container), [
    ...['Ir a una sala', 'Cerrar', 'Nombre de la sala', 'Buscar por nombre', 'Salas'],
    ...['Pedidos', 'Te toca a vos: 1\u00a0permiso · 2\u00a0pedidos · 3\u00a0archivos'],
    ...['Diseño', 'Te escribieron', 'Notas', 'Nuevo', 'Archivo', 'Plan', '(esta sala)'],
    '5 salas',
  ]);
  assert.equal(container.querySelector('.room-options li:last-child span')!.textContent, 'Plan (esta sala)');

  await speak('en');
  assert.deepEqual(readable(container), [
    ...['Go to a room', 'Close', 'Room name', 'Search by name', 'Rooms'],
    ...['Pedidos', 'Your turn: 1\u00a0approval · 2\u00a0requests · 3\u00a0files'],
    ...['Diseño', 'Message for you', 'Notas', 'New', 'Archivo', 'Plan', '(this room)'],
    '5 rooms',
  ]);

  await typeInto(field, 'not');
  assert.equal(found(), '1 room');
  await typeInto(field, 'nada');
  assert.equal(found(), 'No rooms with that name');

  await speak('es');
  assert.equal(found(), 'No hay salas con ese nombre');
  assert.equal(field.value, 'nada');
});

test('la barra de «Te toca a vos» cambia de idioma', async (t) => {
  const speak = following(t);
  const waiting = room('Pedidos', { participants: [person, ana], asks: [ask(1)], pendingChanges: 2 });
  const { container } = await mount(t, createElement(YourTurnBar, { room: waiting, reviewing: false, hidden: false, onOpen() {} }));

  assert.deepEqual(readable(container), ['Te toca a vos', 'Ana te pide: ¿Sigo con el plan? · 2 archivos para aplicar', 'Ver']);
  await speak('en');
  assert.deepEqual(readable(container), ['Your turn', 'Ana asks you: ¿Sigo con el plan? · 2 files to apply', 'View']);
  await speak('es');
  assert.deepEqual(readable(container), ['Te toca a vos', 'Ana te pide: ¿Sigo con el plan? · 2 archivos para aplicar', 'Ver']);
});
