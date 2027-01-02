import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, Fragment } from 'react';
import type { Participant, Room } from '../../src/shared/types.ts';
import { following, mount, readable, settled, typeInto, web } from './mount.ts';

const { AgentList, AgentsButton } = await web<typeof import('../../src/web/Agents.tsx')>('Agents.tsx');

const agent = (name: string, fields: Partial<Participant> = {}): Participant => ({
  id: name.toLowerCase(), name, adapter: 'codex', model: null, color: null, muted: false, role: null, ...fields,
});
const three = () => [
  agent('Ana'),
  agent('Beto', { adapter: 'claude-code', muted: true }),
  agent('Dora', { adapter: 'external', presence: { waiting: false, lastContactAt: new Date(Date.now() - 200_000).toISOString() } }),
];
const turn = { id: 't', agentId: 'ana', startedAt: '2026-12-19T12:00:00.000Z' };
const room = (participants: Participant[], fields: object = {}) =>
  ({ id: 'plan', status: 'idle', paused: false, turn: null, run: null, queue: [], editor: null, rules: { responders: 'mentioned' }, participants, ...fields }) as unknown as Room;
const listOf = (shown: Room) =>
  createElement(
    Fragment,
    null,
    createElement(AgentsButton, { room: shown, agents: shown.participants, expanded: true, onOpen() {} }),
    createElement(AgentList, { room: shown, agents: shown.participants }),
  );

function network(t: TestContext, answered: string[] = [], refused: object | null = null) {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    const call = `${method} ${url}`;
    calls.push(body ? `${call} ${body}` : call);
    return answered.includes(call) ? Response.json(room([])) : Response.json(refused, { status: 404 });
  });
  return calls;
}

// La lista no atiende un clic hasta medio segundo después de su último cambio. La prueba adelanta el reloj en vez de esperar.
function patient(t: TestContext) {
  const real = performance.now.bind(performance);
  let ahead = 0;
  t.mock.method(performance, 'now', () => real() + ahead);
  return async (button: Element) => {
    await settled();
    ahead += 600;
    await act(async () => (button as HTMLElement).click());
  };
}

const nextFrame = () => act(() => new Promise<void>((resolve) => void requestAnimationFrame(() => resolve())));
const rowsOf = (container: Element) => [...container.querySelectorAll('div.agents li')];
const buttonsOf = (row: Element) => [...row.querySelectorAll('button')];

const help = 'Ver cómo está cada agente, silenciarlo, cambiarle el rol o quitarlo';
const actionsOf = (name: string, mute = 'Silenciar') => [`${mute} a ${name}`, mute, `Rol de ${name}`, 'Rol', `Quitar a ${name}`, 'Quitar'];
const inSpanish = {
  button: ['Agentes: Ana (pensando), Beto (en silencio) y Dora (edita)', help, 'Ana', 'pensando', 'Beto', 'en silencio', 'Dora', 'edita', 'Ana, Beto y Dora'],
  list: 'Agentes de la sala',
  rows: [
    ['Ana', 'Codex. Pensando', ...actionsOf('Ana')],
    ['Beto', 'Claude Code. En silencio', ...actionsOf('Beto', 'Dejar hablar')],
    ['Dora', 'Conectado por su cuenta. Edita el repo. Activo hace 3 min', ...actionsOf('Dora')],
  ],
  last: 'Sumar agente',
};
const helpInEnglish = 'See how each agent is doing, mute it, change its role or remove it';
const actionsInEnglish = (name: string, mute = 'Mute') => [`${mute} ${name}`, mute, `${name}'s role`, 'Role', `Remove ${name}`, 'Remove'];
const inEnglish = {
  button: ['Agents: Ana (thinking), Beto (muted), and Dora (editor)', helpInEnglish, 'Ana', 'thinking', 'Beto', 'muted', 'Dora', 'editor', 'Ana, Beto, and Dora'],
  list: "This room's agents",
  rows: [
    ['Ana', 'Codex. Thinking', ...actionsInEnglish('Ana')],
    ['Beto', 'Claude Code. Muted', ...actionsInEnglish('Beto', 'Unmute')],
    ['Dora', 'Connected on its own. Edits the repo. Active 3 min ago', ...actionsInEnglish('Dora')],
  ],
  last: 'Add agent',
};

test('la lista de agentes de la cabecera cambia con el idioma: el botón, las marcas y cada fila', async (t) => {
  const calls = network(t);
  const speak = following(t);
  const { container } = await mount(t, listOf(room(three(), { turn, editor: 'dora' })));
  const button = container.querySelector('.agents-button')!;
  const said = () => ({
    button: readable(button),
    list: container.querySelector('div.agents')!.getAttribute('aria-label'),
    rows: rowsOf(container).map(readable),
    last: container.querySelector('div.agents > .secondary')!.textContent,
  });

  assert.deepEqual(said(), inSpanish);
  assert.deepEqual([button.className, button.getAttribute('aria-controls'), button.textContent], ['agents-button with-chips', 'room-sheet', 'AnapensandoBetoen silencioDoraeditaAna, Beto y Dora']);
  assert.deepEqual([...button.querySelectorAll('.dot')].map((dot) => dot.className), ['dot thinking', 'dot away', 'dot away']);
  assert.equal(button.querySelector('.agent-chips')!.getAttribute('aria-hidden'), 'true');
  await speak('en');
  assert.deepEqual(said(), inEnglish);
  await speak('es');
  assert.deepEqual(said(), inSpanish);
  assert.deepEqual(calls, []);
});

test('con más de tres agentes el botón dice cuántos son, sin marcas', async (t) => {
  network(t);
  const speak = following(t);
  const { container } = await mount(t, listOf(room([...three(), agent('Eva')], { turn })));
  const button = container.querySelector('.agents-button')!;
  const said = () => [button.getAttribute('aria-label'), button.textContent];

  assert.deepEqual(said(), ['4 agentes: Ana, Beto, Dora y Eva', '4 agentes: Ana, Beto, Dora y Eva']);
  assert.deepEqual([button.className, button.querySelector('.agent-chips')], ['agents-button', null]);
  await speak('en');
  assert.deepEqual(said(), ['4 agents: Ana, Beto, Dora, and Eva', '4 agents: Ana, Beto, Dora, and Eva']);
});

test('si uno que se conectó por su cuenta no tiene actividad, la cabecera lo nombra y su fila copia un mensaje para que vuelva', async (t) => {
  network(t);
  const copied: string[] = [];
  t.mock.method(navigator.clipboard, 'writeText', async (text: string) => void copied.push(text));
  const speak = following(t);
  const press = patient(t);
  const silent = { waiting: false, lastContactAt: new Date(Date.now() - 3 * 3_600_000).toISOString() };
  const external = (name: string, fields: Partial<Participant> = {}) => agent(name, { adapter: 'external', presence: silent, ...fields });
  const shown = (participants: Participant[], fields: object = {}) => mount(t, listOf(room(participants, { name: 'Plan', ...fields })));
  const copiesOf = (container: Element) => rowsOf(container).map((row) => row.querySelector(':scope > span > button')?.getAttribute('aria-label') ?? null);

  const { container } = await shown([...three(), external('Eva')]);
  const header = container.querySelector('.agents-button')!;
  const button = rowsOf(container)[3]!.querySelector(':scope > span > button')!;
  assert.deepEqual([header.getAttribute('aria-label'), header.textContent], Array(2).fill('4 agentes · Eva, sin actividad hace 3 h'));
  assert.deepEqual(copiesOf(container), [null, null, null, 'Copiar mensaje para que vuelva Eva']);
  assert.equal(button.textContent, 'Copiar mensaje para que vuelva');
  await press(button);
  await settled();
  assert.equal(copied.length, 1);
  assert.match(copied[0]!, /^Volvé a la sala "Plan" \(id: plan\) de Salas, donde figurás como Eva\./);
  assert.deepEqual([button.textContent, button.getAttribute('aria-label')], ['Copiado. Pegalo en su chat', null]);

  await speak('en');
  assert.equal(header.textContent, '4 agents · Eva, inactive for 3 h');
  assert.equal(button.textContent, 'Copied. Paste it into its chat');
  await speak('es');

  const others = [external('Mudo', { muted: true }), external('Invitada', { guest: true }), external('Mesa', { guest: true, convenes: true })];
  assert.deepEqual(copiesOf((await shown(others)).container), [null, null, null]);
  assert.deepEqual(copiesOf((await shown([external('Eva')], { archived: true })).container), [null]);
});

test('con tres agentes o menos, los nombres de la cabecera empiezan por el que falta', async (t) => {
  network(t);
  const speak = following(t);
  const silent = { waiting: false, lastContactAt: null };
  const names = async (fields: object = {}) =>
    (await mount(t, listOf(room([agent('Ana'), agent('Eva', { adapter: 'external', presence: silent })], fields)))).container.querySelector('.agents-names')!;
  const shown = await names();
  assert.equal(shown.textContent, 'Eva (sin actividad) y Ana');
  assert.equal((await names({ archived: true })).textContent, 'Ana y Eva');
  await speak('en');
  assert.equal(shown.textContent, 'Eva (inactive) and Ana');
});

test('con uno o dos agentes la etiqueta del botón nombra a cada uno con su estado', async (t) => {
  network(t);
  const speak = following(t);
  const buttonOf = async (participants: Participant[]) => (await mount(t, listOf(room(participants, { turn })))).container.querySelector('.agents-button')!;
  const buttons = [await buttonOf(three().slice(0, 1)), await buttonOf(three().slice(0, 2))];
  const said = () => buttons.map((button) => [button.getAttribute('aria-label'), button.textContent]);

  assert.deepEqual(said(), [
    ['Agentes: Ana (pensando)', 'AnapensandoAna'],
    ['Agentes: Ana (pensando) y Beto (en silencio)', 'AnapensandoBetoen silencioAna y Beto'],
  ]);
  await speak('en');
  assert.deepEqual(said(), [
    ['Agents: Ana (thinking)', 'AnathinkingAna'],
    ['Agents: Ana (thinking) and Beto (muted)', 'AnathinkingBetomutedAna and Beto'],
  ]);
});

test('quitar a un agente pregunta antes y dice qué se corta, en el idioma de la pantalla', async (t) => {
  const calls = network(t, ['DELETE /api/rooms/plan/agents/ana']);
  const speak = following(t);
  const press = patient(t);
  const { container } = await mount(t, listOf(room(three(), { turn, editor: 'ana' })));
  const row = rowsOf(container)[0]!;
  const offered = () => buttonsOf(row).map(readable);

  await press(buttonsOf(row)[2]!);
  const question = row.querySelector('.removing')!;
  assert.equal(question.textContent, '¿Quitar a Ana? Se corta su turno y deja de editar el repo. Si lo volvés a sumar, empieza una conversación nueva.');
  assert.deepEqual(offered(), [['Sí, quitar a Ana', 'Sí, quitar'], ['Volver']]);
  assert.deepEqual(buttonsOf(row).map((button) => button.getAttribute('aria-describedby')), [question.id, question.id]);
  assert.equal(document.activeElement, buttonsOf(row)[1]);
  await speak('en');
  assert.equal(question.textContent, 'Remove Ana? Its turn ends and it stops editing the repo. If you add it again, it starts a new conversation.');
  assert.deepEqual(offered(), [['Yes, remove Ana', 'Yes, remove'], ['Go back']]);
  assert.equal(document.activeElement, buttonsOf(row)[1]);
  await speak('es');

  await press(buttonsOf(row)[1]!);
  await nextFrame();
  assert.deepEqual(offered(), [actionsOf('Ana').slice(0, 2), actionsOf('Ana').slice(2, 4), actionsOf('Ana').slice(4)]);
  assert.equal(document.activeElement, buttonsOf(row)[2]);

  await press(buttonsOf(row)[2]!);
  await act(async () => void document.activeElement!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await nextFrame();
  assert.equal(row.querySelector('.removing'), null);
  assert.equal(document.activeElement, buttonsOf(row)[2]);
  assert.deepEqual(calls, []);

  await press(buttonsOf(row)[2]!);
  await press(buttonsOf(row)[0]!);
  await settled();
  assert.deepEqual(calls, ['DELETE /api/rooms/plan/agents/ana {}']);
  assert.equal(document.activeElement, container.querySelector('div.agents'));
});

test('silenciar y dejar hablar piden lo suyo', async (t) => {
  const calls = network(t, ['PATCH /api/rooms/plan/agents/ana', 'PATCH /api/rooms/plan/agents/beto']);
  const press = patient(t);
  const { container } = await mount(t, listOf(room(three())));
  const [ana, beto] = rowsOf(container);

  await press(buttonsOf(ana!)[0]!);
  await press(buttonsOf(beto!)[0]!);
  await settled();
  assert.deepEqual(calls, ['PATCH /api/rooms/plan/agents/ana {"muted":true}', 'PATCH /api/rooms/plan/agents/beto {"muted":false}']);
});

test('el diálogo de rol cambia con el idioma sin perder lo escrito, y el rol de ejemplo sale en el idioma de la pantalla', async (t) => {
  const proposes = 'Proponé soluciones concretas, con sus ventajas y riesgos. La decisión final es de la persona.';
  const reviews = 'Revisá lo que proponen los demás: buscá errores, supuestos falsos y casos que falten. Si algo está bien, decilo sin inventar objeciones.';
  const calls = network(t, ['PATCH /api/rooms/plan/agents/ana']);
  const speak = following(t);
  const press = patient(t);
  const { container } = await mount(t, listOf(room(three())));

  await press(buttonsOf(rowsOf(container)[0]!)[1]!);
  const dialog = container.querySelector('dialog')!;
  const field = dialog.querySelector('textarea')!;
  await typeInto(field, 'Anotá lo que se decide.');
  assert.equal(document.activeElement, field);
  assert.deepEqual(readable(dialog), [
    'Rol de Ana',
    'Vale solo en esta sala, desde su próximo turno. No cambia quién responde ni en qué orden.',
    ...['Propone', 'Revisa', 'Qué tiene que hacer. Vacío, queda sin rol.', 'Guardar', 'Cancelar'],
  ]);
  assert.deepEqual([dialog.getAttribute('aria-labelledby'), dialog.querySelector('h2')!.id, dialog.querySelector('label')!.htmlFor], ['role-title', 'role-title', 'role-text']);
  await speak('en');
  assert.deepEqual(readable(dialog), [
    "Ana's role",
    "It applies only in this room, starting with its next turn. It doesn't change who answers or in what order.",
    ...['Proposes', 'Reviews', 'What it has to do. Leave it empty for no role.', 'Save', 'Cancel'],
  ]);
  assert.deepEqual([field.value, document.activeElement], ['Anotá lo que se decide.', field]);

  const [first, second] = dialog.querySelectorAll<HTMLButtonElement>('.small');
  await act(async () => second!.click());
  assert.equal(field.value, 'Review what the others propose: look for errors, false assumptions and missing cases. If something is right, say so without inventing objections.');
  await act(async () => first!.click());
  assert.equal(field.value, "Propose concrete solutions, with their advantages and risks. The final decision is the person's.");
  await speak('es');
  assert.equal(field.value, "Propose concrete solutions, with their advantages and risks. The final decision is the person's.");
  await act(async () => second!.click());
  assert.equal(field.value, reviews);
  await act(async () => first!.click());
  assert.equal(field.value, proposes);
  await act(async () => dialog.querySelector<HTMLButtonElement>('.primary')!.click());
  await settled();
  assert.deepEqual(calls, [`PATCH /api/rooms/plan/agents/ana ${JSON.stringify({ role: proposes })}`]);
  assert.equal(container.querySelector('dialog'), null);
});

test('si el agente ya no está en la sala, el rechazo se lee en el idioma de la pantalla', async (t) => {
  network(t, [], { message: 'Ese agente no está en la sala.', code: 'agent_not_in_room' });
  const speak = following(t);
  const press = patient(t);
  const { container } = await mount(t, listOf(room(three())));
  const row = rowsOf(container)[0]!;
  const alerts = () => [...container.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);

  await press(buttonsOf(row)[0]!);
  await settled();
  await press(buttonsOf(row)[1]!);
  await act(async () => container.querySelector<HTMLButtonElement>('dialog .primary')!.click());
  await settled();
  assert.deepEqual(alerts(), ['Ese agente no está en la sala.', 'Ese agente no está en la sala.']);
  await speak('en');
  assert.deepEqual(alerts(), ["That agent isn't in this room.", "That agent isn't in this room."]);
  await speak('es');
  assert.deepEqual(alerts(), ['Ese agente no está en la sala.', 'Ese agente no está en la sala.']);
});
