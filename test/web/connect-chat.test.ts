import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { AdapterId } from '../../src/shared/adapters.ts';
import type { ProgramConnection } from '../../src/shared/connections.ts';
import { MCP_SERVER_NAME } from '../../src/shared/network.ts';
import type { AdapterStatus, Room } from '../../src/shared/types.ts';
import type { ChatOptions } from '../../src/web/api.ts';
import { following, mount, settled, web } from './mount.ts';

const { ExistingChat, NewChat } = await web<typeof import('../../src/web/ConnectChat.tsx')>('ConnectChat.tsx');
const { invitationText } = await web<typeof import('../../src/web/invitationText.ts')>('invitationText.ts');

type Answer = () => Response | Promise<Response>;
type Speak = ReturnType<typeof following>;
type Refused = Parameters<typeof refusal> extends [number, ...infer Call] ? Call : never;

const START = Date.parse('2026-12-24T12:00:00.000Z');
const POLL = 2500;
const CODE = '33333333-3333-4333-8333-333333333333';
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const target = { name: MCP_SERVER_NAME, url: 'http://127.0.0.1:4310/mcp' };
const options: ChatOptions = { canLaunch: true, canConnect: true, mcpUrl: target.url };
const later = (ms = 600_000) => new Date(Date.now() + ms).toISOString();
const answer = (status: number, body: unknown = null): Answer => () => Response.json(body, { status });
const coded = (status: number, ...call: Refused): Answer => answer(status, refusal(status, ...call).problem);
const unanswered: Answer = () => Promise.reject(new TypeError('Failed to fetch'));
const ticket = (lasts?: number): Answer => () => Response.json({ code: CODE, expiresAt: later(lasts) });
const pending: Answer = () => Response.json({ state: 'pending', expiresAt: later() });
const joined = (present: boolean): Answer => () =>
  Response.json({ state: 'joined', expiresAt: later(), agent: { id: 'ana', name: 'Ana', present, waiting: false, lastContactAt: null } });
const opened = answer(202, { requested: true });
const ready: AdapterStatus = { ok: true, version: '9.9.9', models: null, loggedIn: true };
const missing: AdapterStatus = { ok: false, reason: 'missing', problem: refusal(409, 'program_not_found', { program: 'Claude Code', command: 'claude' }).problem };
const place = (id: string, repo: string | null = null) => ({ id, name: 'Plan de obra', repo }) as unknown as Room;
const written = (room: Room, short: boolean, longWait = false) => invitationText({ room, target, code: CODE, short, longWait });

function network(t: TestContext) {
  const net = {
    sent: [] as { call: string; body: Record<string, string> }[],
    created: ticket(),
    status: pending,
    opened,
    connections: {} as Partial<Record<AdapterId, ProgramConnection>>,
    asked: (start: string) => net.sent.filter(({ call }) => call.startsWith(start)),
  };
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    const call = `${method} ${url}`;
    net.sent.push({ call, body: body === undefined ? {} : JSON.parse(body) });
    if (/^POST \/api\/rooms\/[^/]+\/invitations$/.test(call)) return net.created();
    if (/^GET \/api\/rooms\/[^/]+\/invitations\/[^/]+$/.test(call)) return net.status();
    if (/^POST \/api\/rooms\/[^/]+\/chats$/.test(call)) return net.opened();
    const adapter = /^GET \/api\/connections\/(.+)$/.exec(call)?.[1] as AdapterId | undefined;
    return adapter ? Response.json(net.connections[adapter] ?? { state: 'absent' }) : Response.json(null, { status: 500 });
  });
  return net;
}

// El sondeo y el paso lento salen de este reloj. setTimeout sigue con el de verdad: lo usa settled.
function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: START });
  return async (ms: number) => {
    for (let left = ms; left > 0; left -= POLL) {
      await act(async () => t.mock.timers.tick(Math.min(left, POLL)));
      await settled();
    }
  };
}

function held() {
  let release!: (answer: Answer) => void;
  const waiting = new Promise<Answer>((resolve) => (release = resolve));
  return { answer: (async () => (await waiting)()) as Answer, release };
}

const click = async (button: Element) => {
  await act(async () => (button as HTMLButtonElement).click());
  await settled();
};

const choose = (select: HTMLSelectElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), 'value')!.set!.call(select, value);
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });

async function said<T>(speak: Speak, read: () => T, spanish: T, english: T) {
  assert.deepEqual(read(), spanish);
  await speak('en');
  assert.deepEqual(read(), english);
  await speak('es');
  assert.deepEqual(read(), spanish);
}

interface Flow {
  alert: string | null;
  button: string;
  disabled: boolean;
  mark: string;
  status: string;
  help: string[] | null;
  again: string | null;
  fallback: string | null;
}

const flow = (button: string, disabled: boolean, status: string, more: Partial<Flow> = {}): Flow => ({
  alert: null, button, disabled, mark: 'invitation-state', status, help: null, again: null, fallback: null, ...more,
});

// Solo los hijos directos: adentro del chat existente, cada programa trae su propio estado y sus botones.
function parts(root: Element) {
  const own = [...root.children];
  const status = own.find((each) => each.getAttribute('role') === 'status')!;
  const help = status.nextElementSibling?.tagName === 'DETAILS' ? status.nextElementSibling : null;
  const row = (help ?? status).nextElementSibling;
  return {
    own,
    status,
    help,
    button: own.find((each) => each.className === 'row')!.querySelector('button')!,
    again: row?.className === 'row' ? row.querySelector('button') : null,
  };
}

// Cada texto como está en el DOM, sin recortar: así se ven también los espacios.
function flowOf(root: Element): Flow {
  const { own, status, help, button, again } = parts(root);
  return {
    alert: own.find((each) => each.className === 'error' && each.getAttribute('role') === 'alert')?.textContent ?? null,
    button: button.textContent,
    disabled: button.disabled,
    mark: status.className,
    status: status.textContent,
    help: help && [help.querySelector('summary')!.textContent, ...[...help.querySelectorAll('ol.muted > li')].map((each) => each.textContent)],
    again: again && again.textContent,
    fallback: (own.find((each) => each.tagName === 'TEXTAREA') as HTMLTextAreaElement | undefined)?.value ?? null,
  };
}

const choices = (select: HTMLSelectElement) => [...select.querySelectorAll('option')].map((option) => `${option.value}=${option.textContent}`);

function frameOf(container: Element) {
  const { own } = parts(container);
  const select = container.querySelector<HTMLSelectElement>('#invitation-program');
  return {
    intro: own[0]!.innerHTML,
    repo: own.filter((each) => each !== own[0] && each.tagName === 'P' && each.querySelector('strong')).map((each) => each.innerHTML),
    where: select && [container.querySelector('label[for="invitation-program"]')!.textContent, select.value, ...choices(select)],
    notes: own.slice(-2).map((each) => each.textContent),
  };
}

function formOf(container: Element) {
  const form = container.querySelector('.dialog-form')!;
  const { own } = parts(form);
  const select = form.querySelector<HTMLSelectElement>('#chat-program')!;
  const { button, disabled, mark, status, help, again } = flowOf(form);
  return {
    intro: own[0]!.textContent,
    program: [form.querySelector('label[for="chat-program"]')!.textContent, select.value, select.disabled, ...choices(select)],
    told: own.filter((each) => each.tagName === 'P' && each !== own[0] && each !== parts(form).status).map((each) => [each.className, each.getAttribute('role'), each.innerHTML]),
    button,
    disabled,
    mark,
    status,
    help,
    again,
  };
}

const HELP = {
  es: [
    '¿Entró pero no responde?',
    'Mencionalo en la sala.',
    'Fijate que su chat siga abierto y pedile ahí que vuelva a leer la sala.',
    'Mirá que la sala no esté en pausa ni detenida, y que el agente no esté silenciado.',
    'Si nada de eso alcanza, quitalo de la sala y creá otra invitación.',
  ],
  en: [
    "Joined but isn't replying?",
    'Mention it in the room.',
    'Check that its chat is still open and ask it there to read the room again.',
    "Check that the room isn't paused or stopped, and that the agent isn't muted.",
    'If none of that works, remove it from the room and create another invitation.',
  ],
};
const NOTES = {
  es: [
    'Si tu chat no ve a Salas, abrí uno nuevo y pegá la invitación otra vez.',
    'Con un Claude Code actualizado, en la terminal o en su app, escuchar no gasta uso mientras nadie lo llame. En los demás casos puede gastar aunque no haya mensajes.',
  ],
  en: [
    "If your chat can't see Salas, open a new one and paste the invitation again.",
    "With an up-to-date Claude Code, in the terminal or in its app, listening doesn't count toward your usage while nobody calls it. In other cases it may, even when there are no messages.",
  ],
};
const READS = {
  es: 'Va a poder leer el repo <strong>casa-nueva</strong>. Lo que lea se envía al proveedor de ese programa.',
  en: "It will be able to read the <strong>casa-nueva</strong> repo. What it reads is sent to that program's provider.",
};
const NOT_READY = {
  es: ['error', 'alert', 'Claude Code todavía no está listo. Mirá su tarjeta más arriba.'],
  en: ['error', 'alert', "Claude Code isn't ready yet. Check its card above."],
};

function Opener(props: { room: Room; options: ChatOptions; adapters: Record<AdapterId, AdapterStatus> | null; initial: AdapterId }) {
  const [busy, setBusy] = useState(false);
  return createElement(NewChat, { ...props, busy, setBusy });
}

test('un chat existente: la invitación se copia, se espera y el agente entra, en el idioma de la pantalla', async (t) => {
  const advance = clock(t);
  const speak = following(t);
  const room = place('existente');
  const net = network(t);
  const copied: string[] = [];
  let fails = false;
  let paused: Promise<void> | null = null;
  t.mock.method(navigator.clipboard, 'writeText', async (text: string) => {
    await paused;
    if (fails) throw new Error('Sin permiso');
    copied.push(text);
  });
  const { container } = await mount(t, createElement(ExistingChat, { room, options }));
  await settled();
  const look = () => flowOf(container);
  const copy = () => click(parts(container).button);

  await said(
    speak,
    () => frameOf(container),
    { intro: 'Copiá la invitación y pegala en el chat que usás en esta PC. Lo invita a <strong>Plan de obra</strong>.', repo: [], where: null, notes: NOTES.es },
    { intro: 'Copy the invitation and paste it into the chat you use on this PC. It invites that chat to <strong>Plan de obra</strong>.', repo: [], where: null, notes: NOTES.en },
  );
  await said(speak, look, flow('Copiar invitación', false, ''), flow('Copy invitation', false, ''));

  const creating = held();
  net.created = creating.answer;
  await copy();
  await said(speak, look, flow('Copiar invitación', true, 'Preparando la invitación…'), flow('Copy invitation', true, 'Preparing the invitation…'));
  assert.equal(copied.length, 0);
  creating.release(ticket());
  await settled();
  await said(
    speak,
    look,
    flow('Copiar otra vez', false, 'Invitación copiada. Pegala en tu chat. Esperando que entre…'),
    flow('Copy again', false, 'Invitation copied. Paste it into your chat. Waiting for it to join…'),
  );
  assert.deepEqual(copied, [written(room, false)]);
  assert.ok(copied[0]!.startsWith(`Entrá a la sala "Plan de obra" (id: existente) con la tool room_join del servidor MCP "salas", que es Salas y corre en esta PC: ${target.url}\nPasale también invitation: "${CODE}".\n`));
  const { clientId } = net.asked('POST /api/rooms/existente/invitations')[0]!.body;
  assert.match(clientId!, UUID);
  assert.deepEqual(net.asked('GET /api/rooms/').map(({ call }) => call), [`GET /api/rooms/existente/invitations/${clientId}`]);

  let resume!: () => void;
  paused = new Promise((resolve) => (resume = resolve));
  await copy();
  await said(
    speak,
    look,
    flow('Copiar otra vez', true, 'Invitación copiada. Pegala en tu chat. Esperando que entre…'),
    flow('Copy again', true, 'Invitation copied. Paste it into your chat. Waiting for it to join…'),
  );
  paused = null;
  resume();
  await settled();
  await said(
    speak,
    look,
    flow('Copiar otra vez', false, 'Copiada otra vez. Pegala en tu chat. Esperando que entre…'),
    flow('Copy again', false, 'Copied again. Paste it into your chat. Waiting for it to join…'),
  );
  assert.deepEqual(copied, [written(room, false), written(room, false)]);

  for (const cut of [answer(500), unanswered, coded(403, 'origin_not_allowed')]) {
    net.status = cut;
    await advance(POLL);
    await said(
      speak,
      look,
      flow('Copiar otra vez', false, 'Copiada otra vez. Pegala en tu chat. Esperando que entre… No pude comprobar si entró. Sigo intentando…'),
      flow('Copy again', false, "Copied again. Paste it into your chat. Waiting for it to join… Salas couldn't check whether it joined. Still trying…"),
    );
    net.status = pending;
    await advance(POLL);
    assert.deepEqual(look(), flow('Copiar otra vez', false, 'Copiada otra vez. Pegala en tu chat. Esperando que entre…'));
  }

  await advance(60_000 - 6 * POLL);
  assert.deepEqual(look(), flow('Copiar otra vez', false, 'Copiada otra vez. Pegala en tu chat. Esperando que entre…'));
  await advance(POLL);
  await said(
    speak,
    look,
    flow('Copiar otra vez', false, 'Todavía no entró. Fijate si pegaste la invitación y si tu chat ve a Salas.'),
    flow('Copy again', false, "It hasn't joined yet. Check whether you pasted the invitation and whether your chat can see Salas."),
  );
  net.status = unanswered;
  await advance(POLL);
  await said(
    speak,
    look,
    flow('Copiar otra vez', false, 'Todavía no entró. Fijate si pegaste la invitación y si tu chat ve a Salas. No pude comprobar si entró. Sigo intentando…'),
    flow('Copy again', false, "It hasn't joined yet. Check whether you pasted the invitation and whether your chat can see Salas. Salas couldn't check whether it joined. Still trying…"),
  );
  net.status = pending;
  await advance(POLL);
  assert.deepEqual(look(), flow('Copiar otra vez', false, 'Todavía no entró. Fijate si pegaste la invitación y si tu chat ve a Salas.'));

  fails = true;
  await copy();
  assert.deepEqual(look(), flow('Copiar otra vez', false, 'No se pudo copiar. Copiala a mano y pegala en tu chat. Esperando que entre…', { fallback: written(room, false) }));
  await speak('en');
  assert.deepEqual(look(), flow('Copy again', false, "Couldn't copy it. Copy it by hand and paste it into your chat. Waiting for it to join…", { fallback: written(room, false) }));
  assert.ok(look().fallback!.startsWith('Join the room "Plan de obra" (id: existente) with the room_join tool'));
  await speak('es');
  assert.equal(copied.length, 2);
  const field = container.querySelector('textarea')!;
  assert.deepEqual([field.className, field.getAttribute('rows'), field.hasAttribute('readonly')], ['invitation-text mono', '6', true]);

  net.status = joined(true);
  await advance(POLL);
  await said(
    speak,
    look,
    flow('Copiar invitación', true, '✓ Entró Ana.', { mark: 'invitation-state joined', help: HELP.es, again: 'Invitar a otro' }),
    flow('Copy invitation', true, '✓ Ana joined.', { mark: 'invitation-state joined', help: HELP.en, again: 'Invite another' }),
  );
  assert.equal(parts(container).help!.hasAttribute('open'), false);
  net.status = answer(500);
  await advance(POLL);
  assert.equal(look().status, '✓ Entró Ana.');

  net.status = joined(false);
  await advance(POLL);
  await said(
    speak,
    look,
    flow('Copiar invitación', true, 'Ana entró, pero ya no está en la sala.', { again: 'Crear otra invitación' }),
    flow('Copy invitation', true, 'Ana joined, but is no longer in the room.', { again: 'Create another invitation' }),
  );

  await click(parts(container).again!);
  assert.deepEqual(look(), flow('Copiar invitación', false, ''));
  assert.equal(net.asked('POST /api/rooms/existente/invitations').length, 1);
});

test('una invitación que vence, se pierde o no se puede crear dice qué pasó y deja empezar de nuevo', async (t) => {
  const advance = clock(t);
  const speak = following(t);
  const net = network(t);
  const copied: string[] = [];
  t.mock.method(navigator.clipboard, 'writeText', async (text: string) => void copied.push(text));
  const { container } = await mount(t, createElement(ExistingChat, { room: place('vencida'), options }));
  await settled();
  const look = () => flowOf(container);
  const copy = () => click(parts(container).button);
  const startOver = () => click(parts(container).again!);
  const polls = () => net.asked('GET /api/rooms/vencida/invitations/').length;
  const expired = [
    flow('Copiar invitación', true, 'La invitación venció.', { again: 'Crear otra invitación' }),
    flow('Copy invitation', true, 'The invitation expired.', { again: 'Create another invitation' }),
  ] as const;

  net.created = ticket(2 * POLL);
  await copy();
  await advance(POLL);
  assert.deepEqual(look(), flow('Copiar otra vez', false, 'Invitación copiada. Pegala en tu chat. Esperando que entre…'));
  await advance(POLL);
  await said(speak, look, ...expired);
  await startOver();
  assert.deepEqual(look(), flow('Copiar invitación', false, ''));

  net.created = ticket();
  net.status = () => Response.json({ state: 'expired', expiresAt: later() });
  await copy();
  await said(speak, look, ...expired);
  await startOver();

  net.status = coded(404, 'invitation_unavailable');
  await copy();
  await said(
    speak,
    look,
    flow('Copiar invitación', true, 'Esta invitación ya no sirve.', { again: 'Crear otra invitación' }),
    flow('Copy invitation', true, 'This invitation is no longer valid.', { again: 'Create another invitation' }),
  );
  const asked = polls();
  await advance(2 * POLL);
  assert.equal(polls(), asked);
  await startOver();

  net.status = pending;
  net.created = coded(429, 'invitations_full');
  await copy();
  await said(
    speak,
    look,
    flow('Copiar invitación', true, 'Hay muchas invitaciones sin usar. Esperá unos minutos y probá de nuevo.', { again: 'Volver a intentar' }),
    flow('Copy invitation', true, 'There are too many unused invitations. Wait a few minutes and try again.', { again: 'Try again' }),
  );
  await startOver();
  assert.deepEqual(look(), flow('Copiar invitación', false, ''));

  const failures: [Answer, string, string][] = [
    [coded(409, 'invitation_other_room'), 'Ese intento corresponde a otra sala.', 'That attempt belongs to another room.'],
    [coded(403, 'origin_not_allowed'), 'Origen no permitido.', 'Origin not allowed.'],
    [answer(400, { message: 'body/clientId must match pattern' }), 'body/clientId must match pattern', 'body/clientId must match pattern'],
    [answer(500), 'El servidor respondió 500.', 'The server responded with 500.'],
    [unanswered, 'No hubo respuesta de Salas. Revisá si se hizo antes de repetirlo.', "Salas didn't respond. Check whether it went through before trying again."],
  ];
  for (const [refused, spanish, english] of failures) {
    net.created = refused;
    await copy();
    await said(speak, look, flow('Copiar invitación', false, '', { alert: spanish }), flow('Copy invitation', false, '', { alert: english }));
  }
  assert.equal(copied.length, 3);

  net.created = ticket();
  await copy();
  assert.deepEqual(look(), flow('Copiar otra vez', false, 'Invitación copiada. Pegala en tu chat. Esperando que entre…'));
});

test('la invitación se acorta para el programa elegido, aunque se elija mientras se prepara, y sale en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const room = place('donde');
  const net = network(t);
  net.connections = { 'claude-code': { state: 'same' }, codex: { state: 'outdated' } };
  const copied: string[] = [];
  t.mock.method(navigator.clipboard, 'writeText', async (text: string) => void copied.push(text));
  const { container } = await mount(t, createElement(ExistingChat, { room, options }));
  await settled();
  const select = () => container.querySelector<HTMLSelectElement>('#invitation-program')!;
  const copy = () => click(parts(container).button);

  await said(
    speak,
    () => frameOf(container).where,
    ['¿Dónde la vas a pegar?', '', '=En otro programa', 'claude-code=Claude Code', 'codex=Codex'],
    ['Where will you paste it?', '', '=In another program', 'claude-code=Claude Code', 'codex=Codex'],
  );

  const creating = held();
  net.created = creating.answer;
  await copy();
  await choose(select(), 'codex');
  creating.release(ticket());
  await settled();
  await choose(select(), 'claude-code');
  await copy();
  await choose(select(), '');
  await copy();
  const inSpanish = [written(room, true), written(room, true, true), written(room, false)];
  await speak('en');
  await copy();
  await choose(select(), 'claude-code');
  await copy();

  assert.deepEqual(copied, [...inSpanish, written(room, false), written(room, true, true)]);
  assert.equal(new Set(copied).size, 5);
  for (const text of inSpanish) assert.ok(text.startsWith('Entrá a la sala "Plan de obra" (id: donde) con la tool room_join'), text);
  for (const text of copied.slice(3)) assert.ok(text.startsWith('Join the room "Plan de obra" (id: donde) with the room_join tool'), text);
  assert.equal(net.asked('POST /api/rooms/donde/invitations').length, 1);
});

test('lo que el chat va a poder leer y la falta de una dirección local se dicen en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  network(t);
  const windows = await mount(t, createElement(ExistingChat, { room: place('con-repo', 'C:\\Proyectos\\casa-nueva\\'), options }));
  const posix = await mount(t, createElement(ExistingChat, { room: place('con-otro-repo', '/home/ada/proyectos/otra-casa'), options }));
  const bare = await mount(t, createElement(ExistingChat, { room: place('sin-direccion'), options: { ...options, mcpUrl: null } }));
  await settled();

  await said(speak, () => frameOf(windows.container).repo, [READS.es], [READS.en]);
  assert.deepEqual(frameOf(posix.container).repo, ['Va a poder leer el repo <strong>otra-casa</strong>. Lo que lea se envía al proveedor de ese programa.']);
  await said(speak, () => bare.container.innerHTML, '<p>No hay una dirección local para conectarse.</p>', "<p>There's no local address to connect to.</p>");
});

test('un chat nuevo: abre la ventana, espera y deja abrir otra vez con la misma invitación', async (t) => {
  const advance = clock(t);
  const speak = following(t);
  const net = network(t);
  const { container } = await mount(
    t,
    createElement(Opener, { room: place('nuevo', 'C:\\Proyectos\\casa-nueva'), options, adapters: { 'claude-code': ready, codex: ready }, initial: 'codex' }),
  );
  await settled();
  const look = () => formOf(container);
  const open = () => click(parts(container.querySelector('.dialog-form')!).button);
  const form = (language: 'es' | 'en', button: string, disabled: boolean, status: string, busy = false) => ({
    intro: {
      es: 'Abre un chat nuevo en otra ventana e intenta conectarlo a esta sala. Vas a tener que dejarlo abierto. Usa una carpeta de Salas, no la de tu proyecto.',
      en: "Opens a new chat in another window and tries to connect it to this room. You'll have to keep it open. It uses a Salas folder, not your project's.",
    }[language],
    program: [{ es: 'Programa', en: 'Program' }[language], 'codex', busy, 'claude-code=Claude Code', 'codex=Codex'],
    told: [['muted', null, READS[language]]],
    button,
    disabled,
    mark: 'invitation-state',
    status,
    help: null,
    again: null,
  });
  const both = (spanish: [string, boolean, string, boolean?], english: [string, boolean, string, boolean?]) => said(speak, look, form('es', ...spanish), form('en', ...english));

  await both(['Abrir ventana', false, ''], ['Open window', false, '']);

  const creating = held();
  net.created = creating.answer;
  const opening = held();
  net.opened = opening.answer;
  await open();
  await both(['Abriendo…', true, 'Preparando la invitación…', true], ['Opening…', true, 'Preparing the invitation…', true]);
  creating.release(ticket());
  await settled();
  await both(['Abriendo…', true, 'Abriendo la ventana. Esperando que entre…', true], ['Opening…', true, 'Opening the window. Waiting for it to join…', true]);
  opening.release(opened);
  await settled();
  await both(['Abrir ventana', true, 'Abriendo la ventana. Esperando que entre…'], ['Open window', true, 'Opening the window. Waiting for it to join…']);

  await advance(60_000);
  assert.deepEqual(look(), form('es', 'Abrir ventana', true, 'Abriendo la ventana. Esperando que entre…'));
  await advance(POLL);
  await both(
    ['Abrir otra vez', false, 'Todavía no entró. Fijate si el chat te pide confirmar la carpeta o iniciar sesión.'],
    ['Open again', false, "It hasn't joined yet. Check whether the chat is asking you to confirm the folder or to sign in."],
  );

  const reopening = held();
  net.opened = reopening.answer;
  await open();
  await both(
    ['Abriendo…', true, 'Todavía no entró. Fijate si el chat te pide confirmar la carpeta o iniciar sesión.', true],
    ['Opening…', true, "It hasn't joined yet. Check whether the chat is asking you to confirm the folder or to sign in.", true],
  );
  reopening.release(opened);
  await settled();
  assert.deepEqual(look(), form('es', 'Abrir ventana', true, 'Abriendo la ventana. Esperando que entre…'));
  const { clientId } = net.asked('POST /api/rooms/nuevo/invitations')[0]!.body;
  const [first, second] = net.asked('POST /api/rooms/nuevo/chats').map(({ body }) => body) as [Record<string, string>, Record<string, string>];
  assert.equal(net.asked('POST /api/rooms/nuevo/invitations').length, 1);
  assert.deepEqual(first, { adapter: 'codex', clientId, invitation: CODE, launchId: first.launchId });
  assert.deepEqual(second, { ...first, launchId: second.launchId });
  assert.match(first.launchId!, UUID);
  assert.match(second.launchId!, UUID);
  assert.equal(new Set([clientId, first.launchId, second.launchId]).size, 3);
});

test('si abrir el chat falla, lo dice en el idioma de la pantalla, deja reintentar y no tapa que el agente entró', async (t) => {
  const advance = clock(t);
  const speak = following(t);
  const net = network(t);
  const { container } = await mount(t, createElement(Opener, { room: place('falla'), options, adapters: null, initial: 'claude-code' }));
  await settled();
  const look = () => {
    const { told, button, disabled, mark, status, help, again } = formOf(container);
    return { told, button, disabled, mark, status, help, again };
  };
  const open = () => click(parts(container.querySelector('.dialog-form')!).button);
  const shown = (alerts: string[], button: string, disabled: boolean, status: string, more: object = {}) => ({
    told: alerts.map((text) => ['error', 'alert', text]), button, disabled, mark: 'invitation-state', status, help: null, again: null, ...more,
  });
  const unconfirmed = 'No pude confirmar que se abrió. Fijate si ya está la terminal. Si no, cerrá esta ventana y volvé a intentar.';
  const failures: [Answer, string, string][] = [
    [coded(409, 'chat_program_missing'), 'No encontré el programa. Instalalo y volvé a intentar.', 'The program was not found. Install it and try again.'],
    [coded(409, 'chat_unconfirmed'), unconfirmed, "Salas couldn't confirm that it opened. Check whether the terminal is already there. If not, close this window and try again."],
    [coded(429, 'chat_openings_full'), 'Hay demasiadas aperturas recientes. Esperá un momento.', 'There are too many recent attempts to open a chat. Wait a moment.'],
    [coded(409, 'chat_windows_only'), 'Esta apertura está disponible en Windows.', 'Opening a chat this way is only available on Windows.'],
    [coded(409, 'chat_attempt_other'), 'Ese intento corresponde a otro chat.', 'That attempt belongs to another chat.'],
    [coded(400, 'chat_id_invalid'), 'Identificador inválido.', 'Invalid identifier.'],
    [coded(400, 'chat_invitation_invalid'), 'Invitación inválida.', 'Invalid invitation.'],
    [coded(409, 'chat_app_only'), 'Abrí Salas en la app de Windows para iniciar un chat.', 'Open Salas in the Windows app to start a chat.'],
    [coded(409, 'invitation_needs_code'), 'Este intento tiene una invitación. Incluí su código al abrir la ventana.', 'This attempt has an invitation. Include its code when opening the window.'],
    [coded(409, 'invitation_other_attempt'), 'La invitación corresponde a otro intento.', 'The invitation belongs to another attempt.'],
    [coded(409, 'invitation_used_opening'), 'La invitación ya se usó. Consultá el estado antes de abrir otra ventana.', 'The invitation has already been used. Check its status before opening another window.'],
    [coded(404, 'invitation_missing'), 'La invitación no existe para esta sala o ya no está disponible. Pedí otra.', "The invitation doesn't exist for this room or is no longer available. Ask for another."],
    [coded(410, 'invitation_expired'), 'La invitación venció. Creá otra con un intento nuevo.', 'The invitation expired. Create another with a new attempt.'],
    [answer(400, { message: 'body/launchId must match pattern' }), 'body/launchId must match pattern', 'body/launchId must match pattern'],
    [answer(500), 'El servidor respondió 500.', 'The server responded with 500.'],
    [unanswered, 'No hubo respuesta de Salas. Revisá si se hizo antes de repetirlo.', "Salas didn't respond. Check whether it went through before trying again."],
  ];

  assert.deepEqual(look(), shown([], 'Abrir ventana', false, ''));
  for (const [refused, spanish, english] of failures) {
    net.opened = refused;
    await open();
    await said(speak, look, shown([spanish], 'Abrir otra vez', false, ''), shown([english], 'Open again', false, ''));
  }
  assert.equal(net.asked('POST /api/rooms/falla/invitations').length, 1);
  assert.equal(new Set(net.asked('POST /api/rooms/falla/chats').map(({ body }) => body.launchId)).size, failures.length);

  net.status = joined(true);
  await advance(POLL);
  await said(
    speak,
    look,
    shown([], 'Abrir ventana', true, '✓ Entró Ana.', { mark: 'invitation-state joined', help: HELP.es, again: 'Invitar a otro' }),
    shown([], 'Open window', true, '✓ Ana joined.', { mark: 'invitation-state joined', help: HELP.en, again: 'Invite another' }),
  );
  await click(parts(container.querySelector('.dialog-form')!).again!);
  assert.deepEqual(look(), shown([], 'Abrir ventana', false, ''));

  net.status = pending;
  net.opened = coded(409, 'chat_unconfirmed');
  await open();
  assert.deepEqual(look(), shown([unconfirmed], 'Abrir otra vez', false, ''));
  net.opened = opened;
  await open();
  assert.deepEqual(look(), shown([], 'Abrir ventana', true, 'Abriendo la ventana. Esperando que entre…'));
  assert.equal(net.asked('POST /api/rooms/falla/invitations').length, 2);
});

test('un programa que no está listo o una app sin lanzador no dejan abrir, y lo dicen', async (t) => {
  const speak = following(t);
  const net = network(t);
  const adapters = { 'claude-code': missing, codex: ready };
  const { container } = await mount(t, createElement(Opener, { room: place('sin-programa'), options, adapters, initial: 'claude-code' }));
  const closed = await mount(
    t,
    createElement(Opener, { room: place('sin-lanzador', 'C:\\Proyectos\\casa-nueva'), options: { ...options, canLaunch: false }, adapters, initial: 'claude-code' }),
  );
  await settled();
  const look = (from = container) => {
    const { program, told, button, disabled, status } = formOf(from);
    return { program: program[1], told, button, disabled, status };
  };
  const select = (from = container) => from.querySelector<HTMLSelectElement>('#chat-program')!;

  await said(
    speak,
    look,
    { program: 'claude-code', told: [NOT_READY.es], button: 'Abrir ventana', disabled: true, status: '' },
    { program: 'claude-code', told: [NOT_READY.en], button: 'Open window', disabled: true, status: '' },
  );
  await choose(select(), 'codex');
  assert.deepEqual(look(), { program: 'codex', told: [], button: 'Abrir ventana', disabled: false, status: '' });

  net.opened = coded(409, 'chat_program_missing');
  await click(parts(container.querySelector('.dialog-form')!).button);
  assert.deepEqual(look(), { program: 'codex', told: [['error', 'alert', 'No encontré el programa. Instalalo y volvé a intentar.']], button: 'Abrir otra vez', disabled: false, status: '' });
  await choose(select(), 'claude-code');
  assert.deepEqual(look(), { program: 'claude-code', told: [NOT_READY.es], button: 'Abrir ventana', disabled: true, status: '' });

  await said(
    speak,
    () => look(closed.container),
    {
      program: 'claude-code',
      told: [NOT_READY.es, ['', null, 'Para abrirlo desde acá, usá la app de Salas en Windows.'], ['muted', null, READS.es]],
      button: 'Abrir ventana',
      disabled: true,
      status: '',
    },
    {
      program: 'claude-code',
      told: [NOT_READY.en, ['', null, 'To open it from here, use the Salas app on Windows.'], ['muted', null, READS.en]],
      button: 'Open window',
      disabled: true,
      status: '',
    },
  );
  await choose(select(closed.container), 'codex');
  assert.deepEqual(look(closed.container), {
    program: 'codex',
    told: [['', null, 'Para abrirlo desde acá, usá la app de Salas en Windows.'], ['muted', null, READS.es]],
    button: 'Abrir ventana',
    disabled: true,
    status: '',
  });
});

test('el intento sigue al cerrar y reabrir, y no se mezcla con el de otra sala ni con el de la otra forma de entrar', async (t) => {
  const speak = following(t);
  const room = place('persiste');
  const net = network(t);
  const copied: string[] = [];
  t.mock.method(navigator.clipboard, 'writeText', async (text: string) => void copied.push(text));
  const first = await mount(t, createElement(ExistingChat, { room, options }));
  await settled();

  const creating = held();
  net.created = creating.answer;
  await click(parts(first.container).button);
  await first.unmount();
  creating.release(ticket());
  await settled();
  assert.equal(copied.length, 0);

  const again = await mount(t, createElement(ExistingChat, { room, options }));
  await settled();
  const look = () => flowOf(again.container);
  await said(
    speak,
    look,
    flow('Copiar invitación', false, 'La invitación está lista, pero todavía no se copió.'),
    flow('Copy invitation', false, "The invitation is ready, but it hasn't been copied yet."),
  );
  await click(parts(again.container).button);
  const waiting = flow('Copiar otra vez', false, 'Invitación copiada. Pegala en tu chat. Esperando que entre…');
  assert.deepEqual(look(), waiting);
  assert.deepEqual(copied, [written(room, false)]);
  assert.equal(net.asked('POST /api/rooms/persiste/invitations').length, 1);

  const elsewhere = await mount(t, createElement(ExistingChat, { room: place('otra-sala'), options }));
  const other = await mount(t, createElement(Opener, { room, options, adapters: null, initial: 'codex' }));
  await settled();
  assert.deepEqual(flowOf(elsewhere.container), flow('Copiar invitación', false, ''));
  assert.deepEqual([formOf(other.container).button, formOf(other.container).status], ['Abrir ventana', '']);
  assert.deepEqual(look(), waiting);
});
