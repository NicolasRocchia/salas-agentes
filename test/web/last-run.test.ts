import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { Room, Run, RunState } from '../../src/shared/types.ts';
import { following, mount, notLoaded, outline, settled, web } from './mount.ts';

const { LastRun } = await web<typeof import('../../src/web/LastRun.tsx')>('LastRun.tsx');

type Answer = () => Response | Promise<Response>;
type Speak = ReturnType<typeof following>;
type Refused = Parameters<typeof refusal> extends [number, ...infer Call] ? Call : never;
type Lines = string[];

const es = {
  title: 'Comandos',
  try: 'Probar ',
  accepted: 'Los últimos comandos que aceptaste. Corren en una copia con los cambios, con tu usuario.',
  result: {
    passed: (command: string) => [command, '" terminó sin error."'],
    failed: (command: string) => [command, '" terminó con error."'],
    timeout: (command: string) => [command, '" no terminó a tiempo."'],
    broken: (command: string) => [command, '" no se pudo preparar."'],
    cut: (command: string) => [command, '" se cortó."'],
    lost: (command: string) => [command, '" se interrumpió al cerrarse la app."'],
  },
  resultBefore: {
    passed: (command: string) => [command, '" terminó sin error, con una versión anterior de los cambios."'],
    failed: (command: string) => [command, '" terminó con error, con una versión anterior de los cambios."'],
    timeout: (command: string) => [command, '" no terminó a tiempo, con una versión anterior de los cambios."'],
    broken: (command: string) => [command, '" no se pudo preparar, con una versión anterior de los cambios."'],
    cut: (command: string) => [command, '" se cortó, con una versión anterior de los cambios."'],
    lost: (command: string) => [command, '" se interrumpió al cerrarse la app, con una versión anterior de los cambios."'],
  },
  seeOutput: 'Ver la salida',
  loading: 'Cargando…',
  noOutput: 'No imprimió nada.',
  outputUnreadable: 'No se pudo leer la salida.',
  retry: 'Volver a intentar',
  told: {
    room_not_found: 'No existe esa sala.\nSalas disponibles:\n- Otra (un-id)',
    run_missing: 'Ese comando no existe.',
    changes_stale: 'Los cambios ya no son los que estabas viendo. Revisalos de nuevo.',
    run_command_not_accepted: 'Todavía no aceptaste ese comando para este repo.',
    run_request_waiting: 'Primero respondé el pedido del agente para correr un comando.',
    app_closing: 'La app se está cerrando.',
    blind_round_running: 'Primero tiene que terminar la ronda a ciegas.',
    run_busy: 'Ya hay un comando en curso en la sala Otra.',
  },
};

type Said = typeof es;
type Ended = keyof Said['result'];

const BEFORE = '"With an earlier version of the changes, "';

const en: Said = {
  title: 'Commands',
  try: 'Try ',
  accepted: 'The latest commands you accepted. They run in a copy with the changes, under your user account.',
  result: {
    passed: (command) => [command, '" finished without an error."'],
    failed: (command) => [command, '" finished with an error."'],
    timeout: (command) => [command, '" didn\'t finish in time."'],
    broken: (command) => ['"The copy for "', command, '" couldn\'t be prepared."'],
    cut: (command) => [command, '" was stopped."'],
    lost: (command) => [command, '" was interrupted when the app closed."'],
  },
  resultBefore: {
    passed: (command) => [BEFORE, command, '" finished without an error."'],
    failed: (command) => [BEFORE, command, '" finished with an error."'],
    timeout: (command) => [BEFORE, command, '" didn\'t finish in time."'],
    broken: (command) => ['"With an earlier version of the changes, the copy for "', command, '" couldn\'t be prepared."'],
    cut: (command) => [BEFORE, command, '" was stopped."'],
    lost: (command) => [BEFORE, command, '" was interrupted when the app closed."'],
  },
  seeOutput: 'See the output',
  loading: 'Loading…',
  noOutput: 'It printed nothing.',
  outputUnreadable: "The output couldn't be read.",
  retry: 'Try again',
  told: {
    room_not_found: "That room doesn't exist.\nAvailable rooms:\n- Otra (un-id)",
    run_missing: "That command doesn't exist.",
    changes_stale: 'The changes are no longer the ones you were looking at. Check them again.',
    run_command_not_accepted: "You haven't accepted that command for this repo yet.",
    run_request_waiting: "First, respond to the agent's request to run a command.",
    app_closing: 'The app is closing.',
    blind_round_running: 'The blind round has to finish first.',
    run_busy: 'A command is already running in the room Otra.',
  },
};

const RUNS = '/api/rooms/plan/runs';
const ENDED: Ended[] = ['passed', 'failed', 'timeout', 'broken', 'cut', 'lost'];
const UNFINISHED: RunState[] = ['pending', 'running', 'rejected', 'withdrawn'];
const COMMANDS = ['npm test', 'npm run build'];
const DIAGNOSIS = 'C:\\Salas\\repo\\node_modules\\externo es un enlace a C:\\Salas\\otro, fuera del repo. Instalá esa dependencia sin enlazarla.';

const run = (id: string, state: RunState, over: Partial<Run> = {}): Run => ({
  id, repo: 'C:\\Salas\\repo', command: 'npm test', state, requestedBy: 'ana', requesterName: 'Ana', reason: null, repoVersion: 1, exitCode: null, startedAt: null, ...over,
});
const room = (over: Partial<Room> = {}) => ({ id: 'plan', repoVersion: 1, run: null, commands: [], ...over }) as unknown as Room;

const answer = (body: unknown, status = 200): Answer => () => Response.json(body, { status });
const coded = (status: number, ...call: Refused): Answer => answer(refusal(status, ...call).problem, status);

function held() {
  let release!: (answer: Answer) => void;
  const waiting = new Promise<Answer>((resolve) => (release = resolve));
  return { answer: (async () => (await waiting)()) as Answer, release };
}

function network(t: TestContext) {
  const net = {
    sent: [] as string[],
    next: [] as Answer[],
    asked: (...expected: string[]) => assert.deepEqual(net.sent.splice(0), expected),
  };
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    net.sent.push(body === undefined ? `${method} ${url}` : `${method} ${url} ${body}`);
    return (net.next.shift() ?? answer({}))();
  });
  return net;
}

const press = async (button: Element) => {
  await act(async () => (button as HTMLElement).click());
  await settled();
};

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
  function Stage() {
    const [shown, setShown] = useState(first);
    set = setShown;
    return createElement(LastRun, { room: shown, token: 't1' });
  }
  const { container } = await mount(t, createElement(Stage));
  const one = (selector: string) => container.querySelector(selector)!;
  return {
    shown: () => [...container.children].flatMap((each) => outline(each)),
    parts: () => [...container.querySelectorAll('*')],
    tries: () => [...container.querySelectorAll('button')] as HTMLButtonElement[],
    arrive: async (next: Room) => {
      await act(() => set(next));
      await settled();
    },
    retry: async () => {
      await act(async () => (one('.failed button') as HTMLButtonElement).click());
      await settled();
    },
    open: async (open: boolean) => {
      await act(async () => void ((one('details') as HTMLDetailsElement).open = open));
      await settled();
    },
  };
}

const codeOf = (command: string) => `code.command-text "${command}"`;
const section = (P: Said, ...below: (string | Lines)[]) => within('section.rules[aria-labelledby="last-run-title"]', `h2[id="last-run-title"] "${P.title}"`, ...below);
const ending = (P: Said, state: Ended, current: boolean, command = 'npm test') =>
  within(`p${state !== 'passed' ? '.danger' : current ? '' : '.sensitive'}`, (current ? P.result : P.resultBefore)[state](codeOf(command)));
const output = (P: Said, open = false, printed?: string, problem?: string) =>
  within(
    `details${open ? '[open=""]' : ''}`,
    `summary "${P.seeOutput}"`,
    ...(printed !== undefined ? [`pre.run-output "${printed}"`]
      : problem !== undefined ? notLoaded(`${P.outputUnreadable} ${problem}`, P.retry)
      : [`p.muted[role="status"] "${P.loading}"`]),
  );
const tryOf = (P: Said, command: string, off = false) => within(`button.secondary.run-command${off ? '[disabled=""]' : ''}`, `"${P.try}"`, codeOf(command));
const alertOf = (problem: string) => `p.error[role="alert"] "${problem}"`;

test('«Comandos» dice cómo terminó el último, en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  network(t);
  const { shown, parts, arrive } = await stage(t, room());
  assert.deepEqual(shown(), []);

  for (const [index, state] of ENDED.entries()) {
    const command = COMMANDS[index % 2]!;
    await arrive(room({ run: run(`r${index}`, state, { command }) }));
    await said(speak, shown, (P) => section(P, ending(P, state, true, command), output(P)), parts);
    await arrive(room({ repoVersion: 2, run: run(`r${index}`, state, { command }) }));
    await said(speak, shown, (P) => section(P, ending(P, state, false, command), output(P)), parts);
  }

  for (const state of UNFINISHED) {
    await arrive(room({ run: run('r9', state) }));
    assert.deepEqual(shown(), [], state);
    await arrive(room({ run: run('r9', state), commands: ['npm test'] }));
    const off = state === 'pending' || state === 'running';
    await said(speak, shown, (P) => section(P, tryOf(P, 'npm test', off), `p.muted "${P.accepted}"`), parts);
  }
});

test('la salida de un comando se pide al abrirla y, una vez leída, no se vuelve a pedir; lo que falla se lee en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t);
  const { shown, parts, arrive, open, retry } = await stage(t, room({ run: run('r1', 'broken') }));
  const reading = `GET ${RUNS}/r1/output`;
  const tree = (P: Said, ...below: Lines[]) => section(P, ending(P, 'broken', true), ...below);
  net.asked();

  const first = held();
  net.next.push(first.answer);
  await open(true);
  await said(speak, shown, (P) => tree(P, output(P, true)), parts);
  first.release(coded(404, 'run_missing'));
  await settled();
  await said(speak, shown, (P) => tree(P, output(P, true, undefined, P.told.run_missing)), parts);
  net.asked(reading);

  const second = held();
  net.next.push(second.answer);
  await retry();
  await said(speak, shown, (P) => tree(P, output(P, true)), parts);
  second.release(answer({ output: DIAGNOSIS }));
  await settled();
  // La salida es la que guardó el servidor, la misma que lee el agente: no sigue al idioma de la pantalla ni cuando es un diagnóstico de Salas.
  await said(speak, shown, (P) => tree(P, output(P, true, DIAGNOSIS)), parts);
  await open(false);
  await open(true);
  net.asked(reading);

  await arrive(room({ run: run('r2', 'passed') }));
  net.next.push(answer({ output: '' }));
  await open(true);
  await said(speak, shown, (P) => section(P, ending(P, 'passed', true), output(P, true, P.noOutput)), parts);
  net.asked(`GET ${RUNS}/r2/output`);
});

test('Probar corre un comando que ya se aceptó, y cada rechazo se lee en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t);
  const passed = { run: run('r1', 'passed'), commands: COMMANDS };
  const { shown, parts, tries, arrive } = await stage(t, room({ ...passed, archived: true }));
  const starting = (command: string) => `POST ${RUNS} ${JSON.stringify({ command, token: 't1' })}`;
  const tree = (P: Said, { alert, busy = false }: { alert?: string; busy?: boolean } = {}) =>
    section(P, ending(P, 'passed', true), output(P), ...COMMANDS.map((command) => tryOf(P, command, busy)), `p.muted "${P.accepted}"`, ...(alert ? [alertOf(alert)] : []));

  assert.deepEqual(shown(), section(es, ending(es, 'passed', true), output(es)), 'en una sala archivada se ve el resultado, sin nada para correr');
  await arrive(room(passed));
  await said(speak, shown, (P) => tree(P), parts);
  const slow = held();
  net.next.push(slow.answer);
  await press(tries()[1]!);
  await said(speak, shown, (P) => tree(P, { busy: true }), parts);
  for (const each of tries()) await press(each);
  net.asked(starting('npm run build'));
  slow.release(answer({}));
  await settled();
  assert.deepEqual(shown(), tree(es));

  const refusals: [keyof Said['told'], Answer][] = [
    ['room_not_found', coded(404, 'room_not_found', { rooms: '\n- Otra (un-id)' })],
    ['changes_stale', coded(409, 'changes_stale')],
    ['run_command_not_accepted', coded(409, 'run_command_not_accepted')],
    ['run_request_waiting', coded(409, 'run_request_waiting')],
    ['app_closing', coded(409, 'app_closing')],
    ['blind_round_running', coded(409, 'blind_round_running')],
    ['run_busy', coded(409, 'run_busy', { room: 'Otra' })],
  ];
  for (const [code, refused] of refusals) {
    net.next.push(refused);
    await press(tries()[0]!);
    await said(speak, shown, (P) => tree(P, { alert: P.told[code] }), parts);
  }
  net.asked(...Array<string>(refusals.length).fill(starting('npm test')));
});
