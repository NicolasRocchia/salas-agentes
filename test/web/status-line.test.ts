import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { ActiveTurn, Participant, Room, RoomRules, Run, TurnStep } from '../../src/shared/types.ts';
import { following, inBoth, mount, outline, settled, web } from './mount.ts';

const { StatusLine } = await web<typeof import('../../src/web/StatusLine.tsx')>('StatusLine.tsx');

type Answer = () => Response | Promise<Response>;
type Refused = Parameters<typeof refusal> extends [number, ...infer Call] ? Call : never;
type Lines = string[];
type Part = string | Lines;
type Offer = readonly [label: string, title: string];

const mono = (text: string): Lines => [`bdi.mono "${text}"`];

const es = {
  running: (command: Part, elapsed: Part): Part[] => ['Corriendo ', command, ', ', elapsed, '.'],
  cut: 'Cortar',
  thinkingFor: (elapsed: Part): Part[] => ['está pensando, ', elapsed, '.'],
  lastStep: (step: Part): Part[] => ['Lo último: ', step, '.'],
  cutTurn: 'Cortar turno',
  steps: {
    send: (): Part[] => ['publicó su respuesta'],
    repoRead: (path: string): Part[] => ['leyó ', mono(path)],
    docReadSection: (section: string): Part[] => ['leyó del documento la sección ', mono(section)],
    repoSearch: (query: string): Part[] => ['buscó en el repo ', mono(`«${query}»`)],
  },
  said: {
    next: 'Sigue Beto. Van 3 de 6 mensajes.',
    pauseAfterTurn: 'La pausa empieza cuando termine este turno.',
    paused: 'En pausa. Podés escribir: los agentes responden cuando la reanudes.',
    pausedFull: 'En pausa, con la ronda llena. Para que los agentes sigan, reanudá la sala y después escribí algo, o subí o quitá el tope.',
    pausedStopped: 'En pausa. Para que los agentes sigan, reanudá la sala y después escribí algo.',
    full: 'Ronda llena: van 6 de 6 mensajes. Sigue Beto. Si escribís algo, empieza otra ronda.',
    over: 'Ronda llena: van 9 de 4 mensajes. Sigue Beto. Si escribís algo, empieza otra ronda.',
    top: 'Ronda llena: van 30 de 30 mensajes. Sigue Beto. Si escribís algo, empieza otra ronda.',
    stopped: 'Escribí algo para que los agentes sigan.',
    blind: 'Ronda a ciegas. Ya respondió Ana.',
    missing: 'Ronda a ciegas: falta la respuesta de Beto. Reintentá el turno, o escribí algo para cerrarla.',
  },
  resume: ['Reanudar', 'Quita la pausa'] as Offer,
  removeCap: ['Quitar el tope', 'Deja la sala sin tope: los agentes siguen hasta que pauses o detengas. Se vuelve a poner en Ajustes.'] as Offer,
  more: (count: number, from: number, to: number): Offer => [
    `Seguir ${count} más`,
    `Sube el tope de esta sala de ${from} a ${to} mensajes por ronda. Queda así para las próximas: se cambia en Ajustes.`,
  ],
  moreOver: (count: number, from: number, to: number, sent: number): Offer => [
    `Seguir ${count} más`,
    `Sube el tope de esta sala de ${from} a ${to} mensajes por ronda, porque ya van ${sent}. Queda así para las próximas: se cambia en Ajustes.`,
  ],
  told: {
    room_not_found: 'No existe esa sala.\nSalas disponibles:\n- Otra (un-id)',
    origin_not_allowed: 'Origen no permitido.',
    status: 'El servidor respondió 502.',
    changeUnanswered: 'No hubo respuesta de Salas. Revisá si se hizo antes de repetirlo.',
  },
};

type Said = typeof es;
type Told = keyof Said['told'];

const en: Said = {
  running: (command, elapsed) => ['Running ', command, ', ', elapsed, '.'],
  cut: 'Stop command',
  thinkingFor: (elapsed) => ['is thinking, ', elapsed, '.'],
  lastStep: (step) => ['Last step: ', step, '.'],
  cutTurn: 'Skip turn',
  steps: {
    send: () => ['posted its answer'],
    repoRead: (path) => ['read ', mono(path)],
    docReadSection: (section) => ['read the ', mono(section), ' section of the document'],
    repoSearch: (query) => ['searched the repo for ', mono(`“${query}”`)],
  },
  said: {
    next: 'Beto is next. Messages so far: 3 of 6.',
    pauseAfterTurn: 'The pause starts when this turn ends.',
    paused: 'Paused. You can keep writing: the agents will answer when you resume the room.',
    pausedFull: 'Paused, with the round full. For the agents to keep going, resume the room and then write a message, or raise or remove the cap.',
    pausedStopped: 'Paused. For the agents to keep going, resume the room and then write a message.',
    full: 'The round is full. Messages: 6 of 6. Beto is next. Writing a message starts a new round.',
    over: 'The round is full. Messages: 9 of 4. Beto is next. Writing a message starts a new round.',
    top: 'The round is full. Messages: 30 of 30. Beto is next. Writing a message starts a new round.',
    stopped: 'Write a message so the agents can keep going.',
    blind: 'Blind round. Already answered: Ana.',
    missing: 'Blind round: no answer from Beto. Retry a failed turn, or write a message to close the round.',
  },
  resume: ['Resume', 'Ends the pause'],
  removeCap: ['Remove the cap', 'Leaves the room with no cap: the agents keep going until you pause or stop the room. You can set it again in Settings.'],
  more: (count, from, to) => [
    `Keep going for ${count} more`,
    `Raises this room's cap from ${from} to ${to} messages per round. It stays that way for the next rounds: you can change it in Settings.`,
  ],
  moreOver: (count, from, to, sent) => [
    `Keep going for ${count} more`,
    `Raises this room's cap from ${from} to ${to} messages per round, because there are already ${sent}. It stays that way for the next rounds: you can change it in Settings.`,
  ],
  told: {
    room_not_found: "That room doesn't exist.\nAvailable rooms:\n- Otra (un-id)",
    origin_not_allowed: 'Origin not allowed.',
    status: 'The server responded with 502.',
    changeUnanswered: "Salas didn't respond. Check whether it went through before trying again.",
  },
};

const said = inBoth(es, en);

type Seat = Pick<Participant, 'id' | 'name' | 'adapter' | 'color'>;
type Shown = Pick<Room, 'id' | 'status' | 'paused' | 'rules' | 'roundMessages' | 'turn' | 'blind' | 'queue' | 'run'> & { participants: Seat[] };

const NOW = new Date(2026, 11, 15, 12, 0, 16);
const STARTED = new Date(2026, 11, 15, 12).toISOString();
const RUN_STARTED = new Date(2026, 11, 15, 11, 59, 1).toISOString();
const RULES: RoomRules = { responders: 'all', maxAgentMessagesPerRound: 6, unlimited: false, metasalaLiftsLimit: false };
const ANA: Seat = { id: 'ana', name: 'Ana', adapter: 'claude-code', color: '#c2410c' };
const BETO: Seat = { id: 'beto', name: 'Beto', adapter: 'codex', color: null };
const TURN: ActiveTurn = { id: 't', agentId: 'ana', startedAt: STARTED };
const ROOMS = { rooms: '\n- Otra (un-id)' };

const room = (over: Partial<Shown> = {}) =>
  ({ id: 'plan', status: 'idle', paused: false, rules: RULES, roundMessages: 0, turn: null, blind: null, queue: [], run: null, participants: [ANA, BETO], ...over }) as unknown as Room;
const run = (state: Run['state'], id = 'c'): Run => ({
  id, repo: 'C:\\Salas\\repo', command: 'npm test', state, requestedBy: 'ana', requesterName: 'Ana', reason: null, repoVersion: 1, exitCode: null, startedAt: state === 'pending' ? null : RUN_STARTED,
});
const thinking = (over: Partial<ActiveTurn> = {}, rest: Partial<Shown> = {}) => room({ status: 'running', turn: { ...TURN, ...over }, ...rest });
const paused = (over: Partial<Shown> = {}) => room({ paused: true, ...over });
const full = (over: Partial<Shown> = {}) => room({ status: 'limit', roundMessages: 6, queue: ['beto'], ...over });

const answer = (body: unknown, status = 200): Answer => () => Response.json(body, { status });
const coded = (status: number, ...call: Refused): Answer => answer(refusal(status, ...call).problem, status);
const silent: Answer = () => {
  throw new TypeError('fetch failed');
};
const broken: Answer = () => new Response('<html>', { status: 502 });
const REFUSED: [Told, Answer][] = [
  ['room_not_found', coded(404, 'room_not_found', ROOMS)],
  ['origin_not_allowed', coded(403, 'origin_not_allowed')],
  ['status', broken],
  ['changeUnanswered', silent],
];

function held() {
  let release!: (answer: Answer) => void;
  const waiting = new Promise<Answer>((resolve) => (release = resolve));
  return {
    answer: (async () => (await waiting)()) as Answer,
    release: async (answer: Answer) => {
      release(answer);
      await settled();
    },
  };
}

const sent = {
  cutRun: (id = 'c') => `POST /api/rooms/plan/runs/${id}/cut {}`,
  cutTurn: (id = 't') => `POST /api/rooms/plan/turns/${id}/cut {}`,
  resume: 'POST /api/rooms/plan/resume {}',
  rules: (changes: Partial<RoomRules>) => `PATCH /api/rooms/plan/rules ${JSON.stringify(changes)}`,
};

const press = async (button: Element) => {
  await act(async () => (button as HTMLElement).click());
  await settled();
};
const pressTwice = async (button: Element) => {
  await act(async () => {
    button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 2 }));
  });
  await settled();
};

async function stage(t: TestContext, first: Room) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const net = {
    sent: [] as string[],
    next: [] as Answer[],
    asked: (...expected: string[]) => assert.deepEqual(net.sent.splice(0), expected),
  };
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    net.sent.push(body === undefined ? `${method} ${url}` : `${method} ${url} ${body}`);
    return (net.next.shift() ?? answer({}))();
  });
  const speak = following(t);
  let change!: (room: Room) => void;
  function Shown() {
    const [now, setNow] = useState(first);
    change = setNow;
    return createElement(StatusLine, { room: now });
  }
  const { container } = await mount(t, createElement(Shown));
  const button = (label: string) => {
    const found = [...container.querySelectorAll('button')].find(({ textContent }) => textContent === label);
    assert.ok(found, label);
    return found;
  };
  return {
    net,
    speak,
    button,
    show: (next: Room) => act(() => change(next)),
    lines: () => {
      const [head, ...below] = outline(container);
      assert.equal(head, 'div', 'la barra no deja texto fuera de sus bloques');
      return below.map((line) => line.slice(2));
    },
    kept: () => [...container.querySelectorAll('.now, button, [role="timer"]')],
  };
}

// Como outline: lo que va seguido se lee junto, y un elemento con un solo texto va en un renglón.
function el(head: string, ...below: Part[]): Lines {
  const parts: Part[] = [];
  for (const part of below.filter((each) => each.length > 0)) {
    const last = parts.at(-1);
    if (typeof part === 'string' && typeof last === 'string') parts[parts.length - 1] = last + part;
    else parts.push(part);
  }
  if (parts.length === 1 && typeof parts[0] === 'string') return [`${head} "${parts[0]}"`];
  return [head, ...parts.flatMap((part) => (typeof part === 'string' ? [`"${part}"`] : part)).map((line) => `  ${line}`)];
}

interface Asked {
  busy?: boolean;
  told?: string;
}

const timer = (elapsed: string): Lines => [`span[role="timer"] "${elapsed}"`];
const off = (busy?: boolean) => (busy ? '[disabled=""]' : '');
const alert = (told?: string) => (told ? el('p.error[role="alert"]', told) : []);

const runBlock = (P: Said, { busy, told }: Asked = {}): Lines =>
  el('div.now', el('div.now-text', el('p', ...P.running(['code.command-text "npm test"'], timer('1:15'))), el(`button.plain${off(busy)}`, P.cut), alert(told)));

const turnBlock = (P: Said, { who = ANA, step = [], text = '', busy, told }: Asked & { who?: Seat; step?: Part[]; text?: string } = {}): Lines =>
  el(
    'div.now',
    el(who.color ? `strong[style="color: ${who.color};"]` : 'strong', who.name),
    el(
      'div.now-text',
      el(
        'p',
        [`span.dot.thinking${who.color ? `[style="--agent: ${who.color};"]` : ''}[aria-hidden="true"]`],
        ...P.thinkingFor(timer('0:16')),
        ' ',
        step.length > 0 ? el('span[aria-live="off"]', ...P.lastStep(el('span.step', ...step)), ' ') : [],
        text,
      ),
      el(`button.plain${off(busy)}`, P.cutTurn),
      alert(told),
    ),
  );

const heldBlock = (text: string, offers: Offer[] = [], { busy, told }: Asked = {}): Lines =>
  el(
    'div.now.held',
    el(
      'div.now-text',
      el('p', text),
      offers.length > 0 ? el('div.held-actions', ...offers.map(([label, title]) => el(`button.small[title="${title}"]${off(busy)}`, label))) : [],
      alert(told),
    ),
  );

test('una sala tranquila no muestra nada, y lo que está en marcha se lee en los dos idiomas', async (t) => {
  const { speak, show, lines, kept } = await stage(t, room());
  assert.deepEqual(lines(), []);
  await show(room({ run: run('pending') }));
  assert.deepEqual(lines(), [], 'un pedido de corrida sin responder no es una corrida en marcha');
  await show(room({ run: run('failed') }));
  assert.deepEqual(lines(), [], 'ni lo es una corrida que ya terminó');

  await show(room({ run: run('running') }));
  await said(speak, lines, (P) => runBlock(P), kept);

  await show(thinking({}, { roundMessages: 3, queue: ['beto'] }));
  await said(speak, lines, (P) => turnBlock(P, { text: P.said.next }), kept);

  await show(thinking({}, { run: run('running') }));
  await said(speak, lines, (P) => [...runBlock(P), ...turnBlock(P)], kept);

  await show(thinking({}, { paused: true }));
  await said(speak, lines, (P) => turnBlock(P, { text: P.said.pauseAfterTurn }), kept);

  await show(thinking({ agentId: 'beto' }));
  await said(speak, lines, (P) => turnBlock(P, { who: BETO }), kept);
});

test('un turno cuyo agente ya salió de la sala se muestra sin nombre hasta que la sala lo corta', async (t) => {
  const { speak, lines, kept } = await stage(t, thinking({ agentId: 'zoe' }));
  await said(speak, lines, (P) => turnBlock(P, { who: { ...BETO, name: '' } }), kept);
});

test('del último paso dice qué hizo el agente y marca sobre qué, sin anunciarlo', async (t) => {
  const { speak, show, lines, kept } = await stage(t, thinking());
  const steps: [TurnStep, (P: Said) => Part[]][] = [
    [{ tool: 'send', target: null }, (P) => P.steps.send()],
    [{ tool: 'repo_read', target: 'src/cache.ts' }, (P) => P.steps.repoRead('src/cache.ts')],
    [{ tool: 'doc_read', target: 'Plan' }, (P) => P.steps.docReadSection('Plan')],
    [{ tool: 'repo_search', target: 'ttl' }, (P) => P.steps.repoSearch('ttl')],
  ];
  for (const [step, did] of steps) {
    await show(thinking({ step }, { roundMessages: 3, queue: ['beto'] }));
    await said(speak, lines, (P) => turnBlock(P, { step: did(P), text: P.said.next }), kept);
  }
});

test('de un paso que no dice sobre qué fue, la barra no cuenta nada', async (t) => {
  const { speak, lines, kept } = await stage(t, thinking({ step: { tool: 'repo_read', target: null } }));
  await said(speak, lines, (P) => turnBlock(P), kept);
});

test('lo que frena la sala dice cómo seguir y ofrece lo que la destraba', async (t) => {
  const { net, speak, button, show, lines, kept } = await stage(t, paused());
  await act(async () => button(es.resume[0]).focus());
  await said(speak, lines, (P) => heldBlock(P.said.paused, [P.resume]), kept);

  await show(paused({ status: 'limit', roundMessages: 6, queue: ['beto'] }));
  await said(speak, lines, (P) => heldBlock(P.said.pausedFull, [P.resume]), kept);

  await show(paused({ status: 'stopped' }));
  await said(speak, lines, (P) => heldBlock(P.said.pausedStopped, [P.resume]), kept);

  await show(full());
  await said(speak, lines, (P) => heldBlock(P.said.full, [P.more(6, 6, 12), P.removeCap]), kept);

  await show(full({ roundMessages: 9, rules: { ...RULES, maxAgentMessagesPerRound: 4 } }));
  await said(speak, lines, (P) => heldBlock(P.said.over, [P.moreOver(4, 4, 13, 9), P.removeCap]), kept);
  await press(button(es.moreOver(4, 4, 13, 9)[0]));
  net.asked(sent.rules({ maxAgentMessagesPerRound: 13 }));

  await show(full({ roundMessages: 30, rules: { ...RULES, maxAgentMessagesPerRound: 30 } }));
  await said(speak, lines, (P) => heldBlock(P.said.top, [P.removeCap]), kept);

  await show(room({ status: 'stopped' }));
  await said(speak, lines, (P) => heldBlock(P.said.stopped), kept);

  await show(room({ blind: { ana: 'answered', beto: 'pending' } }));
  await said(speak, lines, (P) => heldBlock(P.said.blind), kept);

  await show(room({ blind: { ana: 'answered', beto: 'failed' } }));
  await said(speak, lines, (P) => heldBlock(P.said.missing), kept);
});

interface Place {
  name: string;
  shown: () => Room;
  label: (P: Said) => string;
  request: string;
  block: (P: Said, asked?: Asked) => Lines;
}

const PLACES: Place[] = [
  { name: 'cortar una corrida', shown: () => room({ run: run('running') }), label: (P) => P.cut, request: sent.cutRun(), block: runBlock },
  { name: 'cortar un turno', shown: () => thinking(), label: (P) => P.cutTurn, request: sent.cutTurn(), block: turnBlock },
  { name: 'reanudar', shown: paused, label: (P) => P.resume[0], request: sent.resume, block: (P, asked) => heldBlock(P.said.paused, [P.resume], asked) },
  {
    name: 'seguir un poco más',
    shown: full,
    label: (P) => P.more(6, 6, 12)[0],
    request: sent.rules({ maxAgentMessagesPerRound: 12 }),
    block: (P, asked) => heldBlock(P.said.full, [P.more(6, 6, 12), P.removeCap], asked),
  },
  {
    name: 'quitar el tope',
    shown: full,
    label: (P) => P.removeCap[0],
    request: sent.rules({ unlimited: true }),
    block: (P, asked) => heldBlock(P.said.full, [P.more(6, 6, 12), P.removeCap], asked),
  },
];

for (const { name, shown, label, request, block } of PLACES) {
  test(`${name}: se pide una sola vez y, mientras no llega la respuesta, no deja repetirlo`, async (t) => {
    const { net, speak, button, lines, kept } = await stage(t, shown());
    await pressTwice(button(label(es)));
    net.asked();
    assert.deepEqual(lines(), block(es), 'el segundo clic de un doble clic no pide nada');

    const waiting = held();
    net.next.push(waiting.answer);
    await press(button(label(es)));
    net.asked(request);
    await said(speak, lines, (P) => block(P, { busy: true }), kept);
    await press(button(label(es)));
    net.asked();

    await waiting.release(answer({}));
    assert.deepEqual(lines(), block(es));
  });

  test(`${name}: un rechazo se lee debajo, cambia con el idioma y se borra al volver a pedirlo`, async (t) => {
    const { net, speak, button, lines, kept } = await stage(t, shown());
    for (const [code, refused] of REFUSED) {
      net.next.push(refused);
      await press(button(label(es)));
      net.asked(request);
      await said(speak, lines, (P) => block(P, { told: P.told[code] }), kept);
    }
    const waiting = held();
    net.next.push(waiting.answer);
    await press(button(label(es)));
    net.asked(request);
    assert.deepEqual(lines(), block(es, { busy: true }), 'el rechazo anterior se borra al pedirlo de nuevo');
    await waiting.release(answer({}));
    assert.deepEqual(lines(), block(es));
  });
}

test('lo que le pasó a un turno o a una corrida no queda pegado al que sigue', async (t) => {
  const { net, button, show, lines } = await stage(t, thinking());
  net.next.push(coded(404, 'room_not_found', ROOMS));
  await press(button(es.cutTurn));
  assert.deepEqual(lines(), turnBlock(es, { told: es.told.room_not_found }));
  await show(thinking({ id: 't2' }));
  assert.deepEqual(lines(), turnBlock(es), 'el turno nuevo no hereda el rechazo');
  const late = held();
  net.next.push(late.answer);
  await press(button(es.cutTurn));
  assert.deepEqual(lines(), turnBlock(es, { busy: true }));
  await show(thinking({ id: 't3' }));
  assert.deepEqual(lines(), turnBlock(es), 'ni la espera');
  await late.release(coded(404, 'room_not_found', ROOMS));
  assert.deepEqual(lines(), turnBlock(es), 'la respuesta del turno anterior llega tarde y no se muestra');
  await press(button(es.cutTurn));
  net.asked(sent.cutTurn(), sent.cutTurn('t2'), sent.cutTurn('t3'));

  await show(room({ run: run('running') }));
  net.next.push(coded(404, 'room_not_found', ROOMS));
  await press(button(es.cut));
  assert.deepEqual(lines(), runBlock(es, { told: es.told.room_not_found }));
  await show(room({ run: run('running', 'c2') }));
  assert.deepEqual(lines(), runBlock(es), 'la corrida nueva no hereda el rechazo');
  const slow = held();
  net.next.push(slow.answer);
  await press(button(es.cut));
  assert.deepEqual(lines(), runBlock(es, { busy: true }));
  await show(room({ run: run('running', 'c3') }));
  assert.deepEqual(lines(), runBlock(es), 'ni la espera');
  await slow.release(coded(404, 'room_not_found', ROOMS));
  assert.deepEqual(lines(), runBlock(es), 'la respuesta de la corrida anterior llega tarde y no se muestra');
  await press(button(es.cut));
  net.asked(sent.cutRun(), sent.cutRun('c2'), sent.cutRun('c3'));
});
