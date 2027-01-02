import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, Fragment, useState } from 'react';
import type { Room } from '../../src/shared/types.ts';
import { following, mount, readable, settled, web } from './mount.ts';

const { RoomHeader } = await web<typeof import('../../src/web/RoomHeader.tsx')>('RoomHeader.tsx');

const person = { id: 'human', name: 'Vos', adapter: 'human' };
const room = (id: string, fields: object = {}) =>
  ({ id, name: 'Plan de obra', status: 'idle', paused: false, turn: null, run: null, queue: [], asks: [], raises: [], editor: null, pendingChanges: 0, participants: [person], ...fields }) as unknown as Room;

interface Shown {
  room?: Room;
  compact?: boolean;
  alone?: boolean;
  sheet?: 'document' | 'settings' | null;
}
const headerFor = (did: string[]) =>
  function header({ room: shown = room('plan'), compact = false, alone = false, sheet = null }: Shown = {}) {
    return createElement(RoomHeader, {
      key: shown.id,
      room: shown,
      compact,
      sidebarButton: createElement('button', { className: 'from-frame' }, 'Salas'),
      sheet,
      onSheet: (name) => did.push(name),
      onMesa: () => did.push('mesa'),
      onSearch: () => did.push('buscar'),
      onGoTo: alone ? null : () => did.push('ir'),
    });
  };

function network(t: TestContext, answers: Record<string, () => Response | Promise<Response>> = {}) {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    const call = `${method} ${url}`;
    calls.push(body ? `${call} ${body}` : call);
    return answers[call]?.() ?? Response.json(null, { status: 404 });
  });
  return calls;
}

const actions = (header: Element) => [...header.querySelectorAll('.chat-actions button')];
const stopOf = (header: Element) => header.querySelector('.stop') as HTMLButtonElement;
const press = (button: Element) => act(async () => (button as HTMLElement).click());

const mesaHelp = 'Une esta sala con las de otras personas, en una mesa compartida';
const settingsHelp = 'Repo, reglas y avisos de esta sala';
const inSpanish = [
  ['Documento'],
  [settingsHelp, 'Ajustes'],
  ['Deja terminar el turno y frena lo que sigue', 'Pausar'],
  ['Corta el turno ahora, descarta los que esperaban y frena la sala hasta que escribas', 'Detener'],
  ['Más acciones', 'Más acciones', '⋯'],
  ['Documento'],
  [settingsHelp, 'Ajustes'],
  [mesaHelp, 'Conectar con otras salas'],
  ['Buscar en la sala', 'Ctrl', 'F'],
  ['Ir a una sala…', 'Ctrl', 'K'],
];
const mesaHelpInEnglish = "Joins this room with other people's rooms, at a shared table";
const settingsHelpInEnglish = "This room's repo, rules and notifications";
const inEnglish = [
  ['Document'],
  [settingsHelpInEnglish, 'Settings'],
  ["Lets the current turn finish and doesn't start another", 'Pause'],
  ['Ends the turn now, discards the ones that were waiting and stops the room until you write', 'Stop'],
  ['More actions', 'More actions', '⋯'],
  ['Document'],
  [settingsHelpInEnglish, 'Settings'],
  [mesaHelpInEnglish, 'Connect with other rooms'],
  ['Search the room', 'Ctrl', 'F'],
  ['Go to a room…', 'Ctrl', 'K'],
];

test('en una sala archivada solo se puede buscar e ir a otra', async (t) => {
  network(t);
  const { container } = await mount(t, headerFor([])({ room: room('plan', { archived: true, status: 'stopped', rules: { responders: 'mentioned' }, participants: [person, { id: 'ana', name: 'Ana', adapter: 'codex', model: null, color: null, muted: false, role: null }] }) }));
  assert.deepEqual(actions(container).map(readable), [inSpanish[0], inSpanish[4], inSpanish[5], inSpanish[8], inSpanish[9]]);
  assert.deepEqual([...container.querySelectorAll('.agents-add, .agents')], []);
  assert.equal(container.querySelector('.agent-chip b')!.textContent, 'Ana');
});

test('la cabecera de la sala cambia con el idioma: la mesa, los ajustes, pausar, detener y el menú con sus atajos', async (t) => {
  const calls = network(t);
  const speak = following(t);
  const did: string[] = [];
  const { container } = await mount(t, headerFor(did)());
  const said = () => actions(container).map(readable);

  assert.equal(container.querySelector('h1')!.textContent, 'Plan de obra');
  assert.deepEqual([...container.querySelector('header')!.children].map((part) => `${part.className} ${part.tagName === 'BUTTON' ? part.textContent : ''}`.trim()), [
    'from-frame Salas',
    'chat-title',
    'chat-actions',
  ]);
  assert.deepEqual(said(), inSpanish);
  assert.deepEqual(
    actions(container).map((button) => [button.textContent, button.getAttribute('aria-haspopup')]),
    [
      ...[['Documento', null], ['Ajustes', null], ['Pausar', null], ['Detener', null], ['⋯', null]],
      ...[['Documento', null], ['Ajustes', null], ['Conectar con otras salas', 'dialog'], ['Buscar en la sala Ctrl F', null], ['Ir a una sala… Ctrl K', 'dialog']],
    ],
  );
  assert.deepEqual([...container.querySelectorAll('.room-menu .keys')].map((keys) => keys.getAttribute('aria-hidden')), ['true', 'true']);
  await speak('en');
  assert.deepEqual(said(), inEnglish);
  assert.equal(container.querySelector('h1')!.textContent, 'Plan de obra');
  await speak('es');
  assert.deepEqual(said(), inSpanish);

  const [document, settings, , , , documentInMenu, settingsInMenu, mesa, search, goTo] = actions(container);
  for (const button of [document!, settings!, documentInMenu!, settingsInMenu!, mesa!, search!, goTo!]) await press(button);
  assert.deepEqual(did, ['document', 'settings', 'document', 'settings', 'mesa', 'buscar', 'ir']);
  assert.deepEqual(calls, []);
});

test('según cómo está la sala, la cabecera ofrece reanudar, dice Mesa, no deja detener o no ofrece ir a otra, en el idioma de la pantalla', async (t) => {
  network(t);
  const speak = following(t);
  const header = headerFor([]);
  const guest = { id: 'otra', name: 'Sala de Ada', adapter: 'human', guest: true, convenes: true };
  const { container } = await mount(
    t,
    createElement(
      Fragment,
      null,
      header({ room: room('pausada', { paused: true }) }),
      header({ room: room('en-mesa', { participants: [person, guest] }) }),
      header({ room: room('con-turno', { turn: { id: 't', agentId: 'ana', startedAt: '2026-12-19T12:00:00.000Z' } }) }),
      header({ room: room('detenida', { status: 'stopped' }) }),
      header({ room: room('sola'), alone: true }),
      header({ room: room('con-corrida', { run: { id: 'r', state: 'running' } }) }),
      header({ room: room('con-cola', { queue: ['ana'] }) }),
      header({ room: room('cola-en-pausa', { queue: ['ana'], paused: true }) }),
      header({ room: room('cola-en-tope', { queue: ['ana'], status: 'limit' }) }),
    ),
  );
  const [paused, linked, moving, stopped, alone, ...queued] = [...container.querySelectorAll('header')];
  const said = () => ({
    paused: readable(actions(paused!)[2]!),
    linked: actions(linked!)[7]!.textContent,
    alone: actions(alone!).map((button) => button.textContent),
  });

  assert.deepEqual(said(), {
    paused: ['Quita la pausa', 'Reanudar'],
    linked: 'Mesa',
    alone: ['Documento', 'Ajustes', 'Pausar', 'Detener', '⋯', 'Documento', 'Ajustes', 'Conectar con otras salas', 'Buscar en la sala Ctrl F'],
  });
  await speak('en');
  assert.deepEqual(said(), {
    paused: ['Ends the pause', 'Resume'],
    linked: 'Table',
    alone: ['Document', 'Settings', 'Pause', 'Stop', '⋯', 'Document', 'Settings', 'Connect with other rooms', 'Search the room Ctrl F'],
  });

  assert.deepEqual(
    [paused!, moving!, stopped!, ...queued].map((header) => [stopOf(header).className, stopOf(header).disabled]),
    [
      ...[['plain danger stop calm', false], ['plain danger stop', false], ['plain danger stop calm', true]],
      ...[['plain danger stop', false], ['plain danger stop', false], ['plain danger stop calm', false], ['plain danger stop calm', false]],
    ],
  );
});

test('pausar, reanudar y detener piden lo suyo, y si la sala lo rechaza la cabecera lo avisa en el idioma de la pantalla', async (t) => {
  const refused = 'Una mesa no se detiene, porque solo la persona podría reanudarla y ahí no escribe. Pausala.';
  const pausing = Promise.withResolvers<Response>();
  const calls = network(t, {
    'POST /api/rooms/plan/pause': () => pausing.promise,
    'POST /api/rooms/pausada/resume': () => Response.json(room('pausada')),
    'POST /api/rooms/plan/stop': () => Response.json({ message: refused, code: 'metasala_no_stop' }, { status: 409 }),
  });
  const speak = following(t);
  const header = headerFor([]);
  const { container } = await mount(t, createElement(Fragment, null, header(), header({ room: room('pausada', { paused: true }) })));
  const [open, paused] = [...container.querySelectorAll('header')];
  const alerts = () => [...container.querySelectorAll('.chat-title [role="alert"]')].map((alert) => alert.textContent);

  const locked = (header: Element) => [actions(header)[2], actions(header)[3]].map((button) => (button as HTMLButtonElement).disabled);
  await press(actions(open!)[2]!);
  assert.deepEqual([locked(open!), locked(paused!)], [[true, true], [false, false]]);
  await act(async () => pausing.resolve(Response.json(room('plan', { paused: true }))));
  await settled();
  assert.deepEqual(locked(open!), [false, false]);
  await press(actions(paused!)[2]!);
  await settled();
  assert.deepEqual(calls, ['POST /api/rooms/plan/pause {}', 'POST /api/rooms/pausada/resume {}']);
  assert.deepEqual(alerts(), []);

  await press(actions(open!)[3]!);
  await settled();
  assert.deepEqual(calls.slice(2), ['POST /api/rooms/plan/stop {}']);
  assert.deepEqual(alerts(), [refused]);
  await speak('en');
  assert.deepEqual(alerts(), ["A table can't be stopped, because only the person could resume it and they don't write there. Pause it instead."]);
  await speak('es');
  assert.deepEqual(alerts(), [refused]);
  assert.equal(stopOf(open!).disabled, false);
});

test('con los cambios en revisión, la cabecera queda con el nombre de la sala y sin acciones', async (t) => {
  network(t);
  const { container } = await mount(t, headerFor([])({ compact: true }));
  assert.equal(container.querySelector('header')!.className, 'chat-header compact');
  assert.equal(container.querySelector('h1')!.textContent, 'Plan de obra');
  assert.deepEqual([container.querySelector('.chat-actions'), container.querySelector('.from-frame')], [null, null]);
});

test('la cabecera con un agente se redibuja cuando cambia su estado', async (t) => {
  network(t);
  const ana = { id: 'ana', name: 'Ana', adapter: 'claude-code', color: null, muted: false, role: null };
  const withAna = { participants: [person, ana], rules: { responders: 'all' } };
  const quiet = room('plan', withAna);
  const thinking = room('plan', { ...withAna, turn: { id: 't', agentId: 'ana', startedAt: '2026-12-19T12:00:00.000Z' } });
  let show!: (shown: Room) => void;
  const header = headerFor([]);
  function Changing() {
    const [shown, setShown] = useState(quiet);
    show = setShown;
    return header({ room: shown });
  }
  const { container } = await mount(t, createElement(Changing));
  const agents = () => container.querySelector('.chat-agents')!.textContent;
  const before = agents();
  await act(async () => show(thinking));
  // El observador de la lista de agentes avisa después: si le faltara algo del DOM, fallaría recién ahí.
  await settled();
  assert.match(before, /Ana/);
  assert.notEqual(agents(), before);
  assert.equal(stopOf(container).className, 'plain danger stop');
});

test('Cambios aparece en la cabecera si alguien edita el repo o queda algo por aplicar, y el botón de la hoja abierta lo dice', async (t) => {
  network(t);
  const header = headerFor([]);
  const { container } = await mount(
    t,
    createElement(Fragment, null, header({ sheet: 'document' }), header({ room: room('edita', { editor: 'ana' }) }), header({ room: room('quedan', { pendingChanges: 3 }) })),
  );
  const sheets = [...container.querySelectorAll('header')].map((each) =>
    [...each.querySelectorAll('.chat-actions > [data-sheet]')].map((button) => [button.textContent, button.getAttribute('aria-expanded')]),
  );
  assert.deepEqual(sheets, [
    [['Documento', 'true'], ['Ajustes', 'false']],
    [['Documento', 'false'], ['Cambios', 'false'], ['Ajustes', 'false']],
    [['Documento', 'false'], ['Cambios 3', 'false'], ['Ajustes', 'false']],
  ]);
});
