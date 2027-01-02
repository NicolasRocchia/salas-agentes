import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, Fragment } from 'react';
import type { Room } from '../../src/shared/types.ts';
import type { ReviewSide } from '../../src/web/Frame.tsx';
import { following, mount, readable, web } from './mount.ts';

const { Offline, ReviewViews, SidebarButton } = await web<typeof import('../../src/web/Frame.tsx')>('Frame.tsx');
const { RoomSheet } = await web<typeof import('../../src/web/RoomSheet.tsx')>('RoomSheet.tsx');

const press = (button: Element) => act(() => (button as HTMLElement).click());
const marks = (container: Element) => [...container.querySelectorAll('.side-alert')].map((mark) => [mark.className, mark.getAttribute('role')]);

test('los botones que muestran las salas cambian con el idioma, con sus atajos y lo que pasa en otras salas', async (t) => {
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
    ),
  );
  const buttons = [...container.querySelectorAll('button')];
  const said = () => buttons.map(readable);

  const showRooms = 'Mostrar las salas. Ctrl+B las muestra o las oculta. Ctrl+K busca una. Ctrl+J muestra lo que te espera.';
  const inSpanish = [
    [showRooms, 'Salas'],
    [showRooms, 'Salas', ', otra sala te necesita', '●'],
    [showRooms, 'Salas', ', hay mensajes nuevos en otra sala', '●'],
    [showRooms, 'Salas', ', hay actividad en otra sala', '●'],
  ];
  assert.deepEqual(said(), inSpanish);
  assert.deepEqual(buttons.map((button) => button.textContent), ['Salas', 'Salas ●', 'Salas ●', 'Salas ●']);
  assert.deepEqual(
    buttons.map((button) => [button.className, button.getAttribute('aria-controls'), button.getAttribute('aria-expanded')]),
    [['plain', 'room-list', 'false'], ['plain', 'room-list', 'false'], ['plain', 'room-list', 'true'], ['plain', 'room-list', 'false']],
  );
  assert.deepEqual(marks(container), [['side-alert your-turn-mark', 'img'], ['side-alert', 'img'], ['side-alert', 'img']]);

  await speak('en');
  const showRoomsInEnglish = "Show the rooms. Ctrl+B shows or hides them. Ctrl+K finds one. Ctrl+J shows what's waiting for you.";
  assert.deepEqual(said(), [
    [showRoomsInEnglish, 'Rooms'],
    [showRoomsInEnglish, 'Rooms', ', another room needs you', '●'],
    [showRoomsInEnglish, 'Rooms', ', new messages in another room', '●'],
    [showRoomsInEnglish, 'Rooms', ', activity in another room', '●'],
  ]);
  await speak('es');
  assert.deepEqual(said(), inSpanish);

  for (const button of buttons) await press(button);
  assert.deepEqual(toggled, ['calm', 'needs', 'news', 'busy']);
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

test('la hoja de la sala dice cuál es y cómo se cierra, en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const did: string[] = [];
  const room = { id: 'plan', name: 'Plan', status: 'idle', participants: [], pendingChanges: 0, editor: null } as unknown as Room;
  const { container } = await mount(
    t,
    createElement(RoomSheet, { room, name: 'agents', className: ' side-closed', onClose: () => did.push('cerrar'), onReview() {} }),
  );
  const sheet = container.querySelector('aside.sheet.side-closed')!;
  const said = () => readable(sheet.querySelector('.sheet-head')!);
  assert.equal(sheet.getAttribute('aria-labelledby'), sheet.querySelector('h2')!.id);
  assert.deepEqual(said(), ['Agentes', 'Cerrar (Ctrl+Alt+B)', 'Cerrar']);
  await speak('en');
  assert.deepEqual(said(), ['Agents', 'Close (Ctrl+Alt+B)', 'Close']);
  await press(sheet.querySelector('.sheet-head button')!);
  assert.deepEqual(did, ['cerrar']);
});
