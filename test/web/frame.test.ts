import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, Fragment } from 'react';
import type { Room } from '../../src/shared/types.ts';
import type { ReviewSide } from '../../src/web/Frame.tsx';
import { following, mount, readable, web } from './mount.ts';

const { Offline, PanelButton, ReviewViews, SidebarButton } = await web<typeof import('../../src/web/Frame.tsx')>('Frame.tsx');
const { RoomPanel } = await web<typeof import('../../src/web/RoomPanel.tsx')>('RoomPanel.tsx');

const press = (button: Element) => act(() => (button as HTMLElement).click());
const marks = (container: Element) => [...container.querySelectorAll('.side-alert')].map((mark) => [mark.className, mark.getAttribute('role')]);

test('los botones que muestran las salas y el panel cambian con el idioma, con sus atajos y lo que pasa en otras salas', async (t) => {
  const speak = following(t);
  const toggled: string[] = [];
  const { container } = await mount(
    t,
    createElement(
      Fragment,
      null,
      ...([null, 'needs', 'news', 'busy'] as const).map((alert) =>
        createElement(SidebarButton, { key: alert ?? 'calm', open: alert === 'news', alert, onToggle: () => toggled.push(alert ?? 'calm') }),
      ),
      createElement(PanelButton, { open: true, onToggle: () => toggled.push('panel') }),
    ),
  );
  const buttons = [...container.querySelectorAll('button')];
  const said = () => buttons.map(readable);

  const showRooms = 'Mostrar las salas. Ctrl+B las muestra o las oculta. Ctrl+K busca una. Ctrl+J abre la próxima que te espera.';
  const inSpanish = [
    [showRooms, 'Salas'],
    [showRooms, 'Salas', ', otra sala te necesita', '●'],
    [showRooms, 'Salas', ', hay mensajes nuevos en otra sala', '●'],
    [showRooms, 'Salas', ', hay actividad en otra sala', '●'],
    ['Mostrar el panel. Ctrl+Alt+B lo muestra o lo oculta.', 'Panel'],
  ];
  assert.deepEqual(said(), inSpanish);
  assert.deepEqual(buttons.map((button) => button.textContent), ['Salas', 'Salas ●', 'Salas ●', 'Salas ●', 'Panel']);
  assert.deepEqual(
    buttons.map((button) => [button.className, button.getAttribute('aria-controls'), button.getAttribute('aria-expanded')]),
    [['plain', 'room-list', 'false'], ['plain', 'room-list', 'false'], ['plain', 'room-list', 'true'], ['plain', 'room-list', 'false'], ['plain', 'room-panel', 'true']],
  );
  assert.deepEqual(marks(container), [['side-alert your-turn-mark', 'img'], ['side-alert', 'img'], ['side-alert', 'img']]);

  await speak('en');
  const showRoomsInEnglish = 'Show the rooms. Ctrl+B shows or hides them. Ctrl+K finds one. Ctrl+J opens the next one waiting for you.';
  assert.deepEqual(said(), [
    [showRoomsInEnglish, 'Rooms'],
    [showRoomsInEnglish, 'Rooms', ', another room needs you', '●'],
    [showRoomsInEnglish, 'Rooms', ', new messages in another room', '●'],
    [showRoomsInEnglish, 'Rooms', ', activity in another room', '●'],
    ['Show the panel. Ctrl+Alt+B shows or hides it.', 'Panel'],
  ]);
  await speak('es');
  assert.deepEqual(said(), inSpanish);

  for (const button of buttons) await press(button);
  assert.deepEqual(toggled, ['calm', 'needs', 'news', 'busy', 'panel']);
});

test('al revisar en una ventana angosta, los botones que eligen entre los archivos y la charla cambian con el idioma', async (t) => {
  const speak = following(t);
  const picked: ReviewSide[] = [];
  const views = (side: ReviewSide, alert: 'pending' | 'news' | null) =>
    createElement(ReviewViews, { key: `${side} ${alert}`, side, alert, onPick: (next) => picked.push(next) });
  const { container } = await mount(t, createElement(Fragment, null, views('files', null), views('files', 'pending'), views('chat', 'news')));
  const groups = [...container.querySelectorAll('.review-views[role="group"]')];
  const said = () => groups.map(readable);

  const inSpanish = [
    ['Qué ver', 'Archivos', 'Charla'],
    ['Qué ver', 'Archivos', 'Charla', ', te toca a vos', '●'],
    ['Qué ver', 'Archivos', 'Charla', ', hay mensajes nuevos', '●'],
  ];
  assert.deepEqual(said(), inSpanish);
  assert.deepEqual(groups.map((group) => group.textContent), ['ArchivosCharla', 'ArchivosCharla ●', 'ArchivosCharla ●']);
  assert.deepEqual(
    groups.map((group) => [...group.querySelectorAll('button')].map((button) => button.getAttribute('aria-pressed'))),
    [['true', 'false'], ['true', 'false'], ['false', 'true']],
  );
  assert.deepEqual(marks(container), [['side-alert your-turn-mark', 'img'], ['side-alert', 'img']]);

  await speak('en');
  assert.deepEqual(said(), [
    ['View', 'Files', 'Chat'],
    ['View', 'Files', 'Chat', ', your turn', '●'],
    ['View', 'Files', 'Chat', ', new messages', '●'],
  ]);
  await speak('es');
  assert.deepEqual(said(), inSpanish);

  await press(groups[0]!.querySelectorAll('button')[1]!);
  await press(groups[2]!.querySelectorAll('button')[0]!);
  assert.deepEqual(picked, ['chat', 'files']);
});

test('el aviso de que no hay conexión cambia con el idioma, antes y después de la primera carga', async (t) => {
  const speak = following(t);
  const { container } = await mount(
    t,
    createElement(Fragment, null, createElement(Offline, { key: 'first', loaded: false }), createElement(Offline, { key: 'later', loaded: true })),
  );
  const said = () => [...container.querySelectorAll('.offline[role="status"]')].map((notice) => notice.textContent);

  const inSpanish = ['Conectando con el servidor…', 'Sin conexión con el servidor. Reintentando…'];
  assert.deepEqual(said(), inSpanish);
  await speak('en');
  assert.deepEqual(said(), ['Connecting to the server…', 'No connection to the server. Retrying…']);
  await speak('es');
  assert.deepEqual(said(), inSpanish);
});

test('el panel de la sala cambia con el idioma: su nombre, las pestañas con lo que te espera y el botón que lo oculta', async (t) => {
  const speak = following(t);
  const did: string[] = [];
  const person = { id: 'human', name: 'Vos', adapter: 'human' };
  const ask = (seq: number) => ({ seq, agentId: 'ana', text: '¿Sigo?', at: '2026-12-19T12:00:00.000Z' });
  const room = (id: string, fields: object) =>
    ({ id, name: 'Plan', status: 'idle', paused: false, turn: null, run: null, asks: [], raises: [], participants: [person], pendingChanges: 0, editor: null, ...fields }) as unknown as Room;
  const panel = (shown: Room) =>
    createElement(RoomPanel, {
      key: shown.id,
      room: shown,
      tab: 'pending',
      onTab: (tab) => did.push(tab),
      open: false,
      reviewing: false,
      className: ' side-closed',
      onClose: () => did.push('cerrar'),
      onAnswer() {},
      onShowMessage() {},
      onReview() {},
    });
  const { container } = await mount(t, createElement(Fragment, null, panel(room('quieta', {})), panel(room('con-pedidos', { asks: [ask(1), ask(2)], pendingChanges: 3 }))));
  const panels = [...container.querySelectorAll('aside.panel.side-closed')];
  const said = () => panels.map(readable);

  const inSpanish = [
    ['Te toca, documento y cambios', 'Panel de la sala', 'Te toca', 'Documento', 'Ocultar el panel (Ctrl+Alt+B)', 'Cerrar'],
    ['Te toca, documento y cambios', 'Panel de la sala', 'Te toca', '3', 'Documento', 'Cambios', 'Ocultar el panel (Ctrl+Alt+B)', 'Cerrar'],
  ];
  assert.deepEqual(said(), inSpanish);
  assert.deepEqual(panels.map((shown) => shown.querySelector('.tabs')!.textContent), ['Te tocaDocumentoCerrar', 'Te toca 3DocumentoCambiosCerrar']);
  await speak('en');
  assert.deepEqual(said(), [
    ['Your turn, document and changes', 'Room panel', 'Your turn', 'Document', 'Hide the panel (Ctrl+Alt+B)', 'Close'],
    ['Your turn, document and changes', 'Room panel', 'Your turn', '3', 'Document', 'Changes', 'Hide the panel (Ctrl+Alt+B)', 'Close'],
  ]);
  await speak('es');
  assert.deepEqual(said(), inSpanish);

  assert.deepEqual(
    [...panels[1]!.querySelectorAll('[role="tab"]')].map((tab) => [tab.id, tab.getAttribute('aria-selected'), tab.getAttribute('aria-controls')]),
    [['tab-pending', 'true', 'panel-content'], ['tab-document', 'false', 'panel-content'], ['tab-changes', 'false', 'panel-content']],
  );
  await press(panels[1]!.querySelector('#tab-changes')!);
  await press(panels[0]!.querySelector('.tabs > .small')!);
  assert.deepEqual(did, ['changes', 'cerrar']);
});
