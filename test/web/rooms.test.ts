import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement } from 'react';
import type { Language } from '../../src/shared/texts/index.ts';
import type { Room } from '../../src/shared/types.ts';
import { mount, readable, settled, shared, typeInto, web } from './mount.ts';

const { RoomList } = await web<typeof import('../../src/web/RoomList.tsx')>('RoomList.tsx');
const { GoToRoom } = await web<typeof import('../../src/web/GoToRoom.tsx')>('GoToRoom.tsx');
const { YourTurnBar } = await web<typeof import('../../src/web/YourTurnBar.tsx')>('YourTurnBar.tsx');
const { setLanguage } = await shared<typeof import('../../src/shared/texts/index.ts')>('texts/index.ts');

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

function following(t: TestContext) {
  t.after(() => act(() => setLanguage('es')));
  return (language: Language) => act(() => setLanguage(language));
}

const row = (name: string, line: string[], more: string, options: string, rename: string) => [name, ...line, more, options, '⋯', rename];

test('la lista de salas cambia de idioma con sus estados, lo que te espera, la versión nueva y tu nombre', async (t) => {
  const calls = network(t, '9.9.9');
  const speak = following(t);
  const { container } = await mount(
    t,
    createElement(RoomList, { className: '', inert: false, rooms, activeId: 'plan', unread, disabled: false, onSelect() {}, onCreated() {}, onNextTurn() {} }),
  );
  await settled();
  assert.deepEqual(calls.sort(), ['GET /api/me', 'GET /api/update']);

  const inSpanish = [
    ...['Salas', '127.0.0.1', 'Salas', 'Nueva sala', 'Nueva'],
    ...['Abre la próxima sala que te espera. Ctrl+J', 'Te toca en 1 sala', 'Ctrl', 'J'],
    ...row('Plan', ['En curso.', 'Ana y vos'], 'Opciones de Plan', 'Opciones', 'Cambiar nombre'),
    ...row('Diseño', ['En pausa.', 'Ana, Beto y vos', 'Te escribieron'], 'Opciones de Diseño', 'Opciones', 'Cambiar nombre'),
    ...row('Notas', ['En el tope.', 'Solo vos', 'Nuevo'], 'Opciones de Notas', 'Opciones', 'Cambiar nombre'),
    ...row('Archivo', ['Detenida.', 'Ana y vos'], 'Opciones de Archivo', 'Opciones', 'Cambiar nombre'),
    ...row('Pedidos', ['Ana y vos', 'Te toca a vos: 1\u00a0permiso · 2\u00a0pedidos · 3\u00a0archivos'], 'Opciones de Pedidos', 'Opciones', 'Cambiar nombre'),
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
    ...row('Plan', ['In progress.', 'Ana and you'], 'Options for Plan', 'Options', 'Rename'),
    ...row('Diseño', ['Paused.', 'Ana, Beto, and you', 'Message for you'], 'Options for Diseño', 'Options', 'Rename'),
    ...row('Notas', ['At the cap.', 'Only you', 'New'], 'Options for Notas', 'Options', 'Rename'),
    ...row('Archivo', ['Stopped.', 'Ana and you'], 'Options for Archivo', 'Options', 'Rename'),
    ...row('Pedidos', ['Ana and you', 'Your turn: 1\u00a0permission · 2\u00a0requests · 3\u00a0files'], 'Options for Pedidos', 'Options', 'Rename'),
    ...["There's a new version:", '9.9.9', '.', 'Download', "It opens in your browser. To install it, you'll have to close Salas. Your rooms are kept."],
    ...['Change your name', 'Your name:', 'Ada', 'Powered by', 'Pelatech'],
  ]);
  assert.deepEqual(lines(), ['In progress. Ana and you', "There's a new version: 9.9.9. Download", 'Your name: Ada', 'Powered by Pelatech']);

  await speak('es');
  assert.deepEqual(readable(container), inSpanish);
});

test('los formularios de la lista cambian de idioma sin perder lo escrito', async (t) => {
  const calls = network(t);
  const speak = following(t);
  const { container } = await mount(
    t,
    createElement(RoomList, { className: '', inert: false, rooms: [room('Plan')], activeId: 'plan', unread: {}, disabled: false, onSelect() {}, onCreated() {}, onNextTurn: null }),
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
    ...['Pedidos', 'Your turn: 1\u00a0permission · 2\u00a0requests · 3\u00a0files'],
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
