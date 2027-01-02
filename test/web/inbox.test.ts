import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { Ask, PendingChange, PendingChanges, Room, Run } from '../../src/shared/types.ts';
import { comeBack, following, mount, settled, typeInto, web } from './mount.ts';

const { Inbox } = await web<typeof import('../../src/web/Inbox.tsx')>('Inbox.tsx');
const { readCommitDrafts, writeCommitDrafts } = await web<typeof import('../../src/web/draft.ts')>('draft.ts');
const { RoomTurn } = await web<typeof import('../../src/web/RoomTurn.tsx')>('RoomTurn.tsx');

type Answer = () => Response | Promise<Response>;

const ask = (seq: number, agentId: string, text: string): Ask => ({ seq, agentId, text, at: '2026-12-15T12:00:00.000Z' });
const request = (over: Partial<Run> = {}): Run => ({
  id: 'r1', repo: 'C:\\Salas\\repo', command: 'npm test', state: 'pending', requestedBy: 'ana', requesterName: 'Ana', reason: 'ver si anda', repoVersion: 1, exitCode: null,
  startedAt: null, ...over,
});
const room = (id: string, over: Partial<Room> = {}) =>
  ({
    id, name: id, repoVersion: 1, editor: 'ana', turn: null, paused: false, blind: null, queue: [], pendingChanges: 0, asks: [], raises: [], run: null, status: 'idle',
    changesMark: null, rules: { responders: 'mentioned' },
    participants: [{ id: 'ana', name: 'Ana', adapter: 'claude-code', muted: false }, { id: 'beto', name: 'Beto', adapter: 'codex', muted: false }, { id: 'human', name: 'Ada', adapter: 'human' }],
    ...over,
  }) as unknown as Room;
const file = (path: string, over: Partial<PendingChange> = {}): PendingChange => ({
  path, kind: 'modified', before: 'a\n', after: 'b\n', authors: ['Ana'], reason: 'Lo corrige', sensitive: false, conflict: null, committed: null, ...over,
});
const view = (files: PendingChange[], token = 't1'): PendingChanges => ({ token, head: 'h1', files });

const answer = (body: unknown, status = 200): Answer => () => Response.json(body, { status });
const coded = (status: number, code: Parameters<typeof refusal>[1]): Answer => answer(refusal(status, code as 'app_closing').problem, status);
const CUT: Answer = () => Promise.reject(new TypeError('sin conexión'));

function held() {
  let release!: (answer: Answer) => void;
  const waiting = new Promise<Answer>((resolve) => (release = resolve));
  return { answer: (async () => (await waiting)()) as Answer, release };
}

function network(t: TestContext, now = view([])) {
  const net = { sent: [] as { call: string; body: Record<string, unknown> }[], now, next: [] as Answer[], calls: () => net.sent.splice(0).map(({ call }) => call) };
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    if (method === 'GET') return answer(net.now)();
    net.sent.push({ call: `${method} ${url}`, body: JSON.parse(body ?? '{}') });
    return (net.next.shift() ?? answer({}))();
  });
  return net;
}

const press = async (button: Element) => {
  await act(async () => (button as HTMLElement).click());
  await settled();
};

// La prueba lleva el reloj: el medio segundo que esperan los botones no pasa de verdad, y su borde es exacto.
function patient(t: TestContext) {
  let now = 1_000;
  t.mock.method(performance, 'now', () => now);
  const pass = (ms: number) => void (now += ms);
  const click = async (button: Element) => {
    await settled();
    pass(600);
    await press(button);
  };
  return { pass, click };
}

async function stage(t: TestContext, first: Room[], start: string | null = null) {
  let set!: (next: Room[]) => void;
  const did: string[] = [];
  function Stage() {
    const [rooms, setRooms] = useState(first);
    set = setRooms;
    return createElement(Inbox, {
      rooms,
      start,
      inert: false,
      sidebarButton: null,
      onClose: () => did.push('cerrar'),
      onSeeChat: ({ key }) => did.push(`charla ${key}`),
      onReview: ({ key }, { commit }) => did.push(`revisar ${key} ${commit}`),
      onAsk: (...given) => did.push(given.join(' ')),
    });
  }
  t.after(() => localStorage.clear());
  const { container, unmount } = await mount(t, createElement(Stage));
  await settled();
  await settled();
  return { did, unmount, ...lookAt(container), arrive: async (...next: Room[]) => {
    await act(() => set(next));
    await settled();
    await settled();
  } };
}

async function chatStage(t: TestContext, first: Room) {
  let set!: (next: Room) => void;
  const did: string[] = [];
  function Stage() {
    const [shown, setShown] = useState(first);
    set = setShown;
    return createElement(RoomTurn, {
      room: shown,
      reviewing: false,
      covered: false,
      onReview: (fromRun, { commit }) => did.push(`revisar ${fromRun} ${commit}`),
      onAsk: (...given) => did.push(given.join(' ')),
    });
  }
  const { container } = await mount(t, createElement(Stage));
  await settled();
  await settled();
  return { did, ...lookAt(container), arrive: async (next: Room) => {
    await act(() => set(next));
    await settled();
    await settled();
  } };
}

const lookAt = (container: Element) => ({
  container,
  one: <T extends Element>(selector: string) => container.querySelector<T & Element>(selector)!,
  title: () => container.querySelector('.turn-card h2')?.textContent ?? null,
  rows: () => [...container.querySelectorAll('.inbox-row')].map((row) => `${row.querySelector('.inbox-row-title')!.textContent} · ${row.lastElementChild!.textContent}`),
  said: () => container.querySelector('[role="status"].inbox-said, .room-turn > [role="status"]')!.textContent,
  buttons: () => [...container.querySelectorAll('.turn-card .turn-actions button')].map(({ textContent }) => textContent),
  named: (text: string) => [...container.querySelectorAll('button')].find((button) => button.textContent === text)! as HTMLButtonElement,
  alerts: () => [...container.querySelectorAll('.error')].map(({ textContent }) => textContent),
});

const IGNORED = 'No se tomó el clic: esto recién apareció o cambió. Fijate y volvé a tocar.';

test('la cola muestra lo que espera en todas las salas en el idioma de la pantalla, con lo primero abierto', async (t) => {
  const speak = following(t);
  network(t, view([file('a.ts'), file('b.ts')]));
  const { container, title, rows, buttons, did, one, arrive } = await stage(t, [
    room('Uno', { asks: [ask(7, 'ana', '¿SQLite o Postgres?')], pendingChanges: 2 }),
    room('Dos', { run: request(), raises: [ask(9, 'beto', 'Vamos con SQLite')] }),
    room('Tres'),
  ]);
  const head = () => [one('h1').textContent, one('.inbox-head p')?.textContent ?? null];
  const shown = () => [...head(), title(), ...rows()];
  const inSpanish = [
    'Te toca', '4 pendientes en 2 salas', 'Ana pide permiso para correr un comando',
    'Ana te pide: ¿SQLite o Postgres? · Uno', 'Beto propone mandar a la mesa · Dos', '2 archivos para aplicar · Uno',
  ];
  assert.deepEqual(shown(), inSpanish);
  assert.ok(document.activeElement === one('.turn-card'));
  await speak('en');
  assert.deepEqual(shown(), [
    'Your turn', '4 items waiting in 2 rooms', 'Ana asks for permission to run a command',
    'Ana asks you: ¿SQLite o Postgres? · Uno', 'Beto proposes sending this to the table · Dos', '2 files to apply · Uno',
  ]);
  await speak('es');
  assert.deepEqual(shown(), inSpanish);

  const expected = [
    ['Ana pide permiso para correr un comando', ['Correr', 'Rechazar', 'Ver cambios'], 'Dos/r1'],
    ['Ana te pide: ¿SQLite o Postgres?', ['Responder y cerrar', 'Ver el mensaje', 'Listo, sin responder'], 'Uno/7'],
    ['Beto propone mandar a la mesa', ['Enviar', 'Editar', 'Descartar'], 'Dos/9'],
    ['2 archivos para aplicar', ['Revisar'], 'Uno/files'],
  ] as const;
  for (const [index, [name, offered, key]] of expected.entries()) {
    if (index > 0) await press([...container.querySelectorAll('.inbox-row')][index - 1]!);
    await settled();
    assert.deepEqual([title(), buttons()], [name, offered]);
    await press(one('.turn-about button'));
    assert.deepEqual(did.splice(0), [`charla ${key}`]);
  }

  await arrive(room('Uno'), room('Dos'), room('Tres'));
  const empty = () => [...head(), title(), one('.inbox-scroll > .muted').textContent];
  assert.deepEqual(empty(), ['Te toca', null, null, 'Nada te espera. Acá aparecen los comandos para aprobar, los pedidos y las propuestas de los agentes, y los archivos para aplicar, de todas las salas.']);
  assert.ok(document.activeElement === one('h1'));
});

test('al resolver lo abierto se abre lo que sigue, y un clic apurado no lo aprueba', async (t) => {
  const { pass, click } = patient(t);
  const net = network(t);
  const { title, named, said, one, arrive } = await stage(t, [room('Uno', { run: request() }), room('Dos', { run: request({ id: 'r2', requestedBy: 'beto', requesterName: 'Beto' }) })]);

  await click(named('Correr'));
  assert.deepEqual(net.sent.splice(0), [{ call: 'POST /api/rooms/Uno/runs/r1/approve', body: { token: 't1' } }]);
  await arrive(room('Uno'), room('Dos', { run: request({ id: 'r2', requestedBy: 'beto', requesterName: 'Beto' }) }));
  assert.equal(title(), 'Beto pide permiso para correr un comando');
  assert.equal(said(), 'Aceptaste el comando de Ana.');
  assert.ok(document.activeElement === one('.turn-card'));

  await press(named('Correr'));
  pass(499);
  await press(named('Correr'));
  assert.deepEqual(net.calls(), []);
  assert.equal(said(), IGNORED);
  pass(1);
  await press(named('Correr'));
  assert.deepEqual(net.calls(), ['POST /api/rooms/Dos/runs/r2/approve']);
});

test('lo que llega va al final y no cambia lo que estaba abierto', async (t) => {
  network(t);
  const first = ask(7, 'ana', '¿SQLite o Postgres?');
  const { title, rows, arrive } = await stage(t, [room('Uno'), room('Dos', { asks: [first] })]);
  await arrive(room('Uno', { run: request() }), room('Dos', { asks: [first] }));
  assert.equal(title(), 'Ana te pide: ¿SQLite o Postgres?');
  assert.deepEqual(rows(), ['Ana pide permiso para correr un comando · Uno']);
});

test('responder desde la cola manda un solo mensaje, lo dirige a quien preguntó y cierra el pedido', async (t) => {
  const { click } = patient(t);
  const net = network(t);
  const question = ask(7, 'ana', '¿SQLite o Postgres?');
  const { one, named, said } = await stage(t, [room('Uno', { asks: [question] })]);
  const field = one<HTMLTextAreaElement>('textarea');
  assert.equal(one('label').textContent, 'Tu respuesta a Ana');
  assert.ok(named('Responder y cerrar').disabled);
  await typeInto(field, 'SQLite');

  const slow = held();
  net.next.push(slow.answer);
  await click(named('Responder y cerrar'));
  await click(named('Responder y cerrar'));
  assert.equal(net.sent.length, 1);
  slow.release(answer({}));
  await settled();
  await settled();
  const [message, close] = net.sent.splice(0);
  assert.deepEqual([message!.call, message!.body.body], ['POST /api/rooms/Uno/messages', '@Ana, SQLite']);
  assert.deepEqual(close, { call: 'POST /api/rooms/Uno/asks/done', body: { seqs: [7] } });
  assert.equal(said(), 'Le respondiste a Ana.');
});

test('si no se sabe si la respuesta salió, repetirla no la duplica, y si salió pero no se cerró, solo se cierra', async (t) => {
  const { click } = patient(t);
  const net = network(t);
  const { one, named, alerts, buttons, container } = await stage(t, [room('Dudas', { asks: [ask(7, 'ana', '¿SQLite o Postgres?')] })]);
  await typeInto(one<HTMLTextAreaElement>('textarea'), 'SQLite');
  net.next.push(CUT);
  await click(named('Responder y cerrar'));
  const [lost] = net.sent.splice(0);
  assert.ok(one<HTMLTextAreaElement>('textarea').readOnly);
  assert.equal(alerts().length, 1);
  assert.deepEqual(buttons(), ['Reintentar', 'Descartar', 'Ver el mensaje']);

  net.next.push(answer({}), coded(409, 'app_closing'));
  await click(named('Reintentar'));
  const [again, close] = net.sent.splice(0);
  assert.deepEqual(again, lost);
  assert.equal(close!.call, 'POST /api/rooms/Dudas/asks/done');
  assert.equal(container.querySelector('textarea'), null);
  assert.match(one('.turn-body').textContent!, /^Tu respuesta salió, pero el pedido sigue abierto\./);
  await click(named('Cerrar el pedido'));
  assert.deepEqual(net.calls(), ['POST /api/rooms/Dudas/asks/done']);
});

test('una respuesta sin mandar se conserva al salir, y si el pedido se cerró, se puede copiar o descartar', async (t) => {
  network(t);
  const question = ask(7, 'ana', '¿SQLite o Postgres?');
  const first = await stage(t, [room('Uno', { asks: [question] })]);
  await typeInto(first.one<HTMLTextAreaElement>('textarea'), 'SQLite, porque');
  await first.unmount();
  const { one, arrive, container, named } = await stage(t, [room('Uno', { asks: [question] })]);
  assert.equal(one<HTMLTextAreaElement>('textarea').value, 'SQLite, porque');
  await arrive(room('Uno'));
  assert.deepEqual([...container.querySelectorAll('.unsent-reply p')].map(({ textContent }) => textContent), ['Uno · El pedido ya se cerró y esta respuesta no se envió:', 'SQLite, porque']);
  await press(named('Descartar'));
  assert.equal(container.querySelector('.unsent-reply'), null);
});

test('si el pedido se cierra con la respuesta sin confirmar, se dice y se reintenta el mismo envío', async (t) => {
  const { click } = patient(t);
  const net = network(t);
  const { one, named, arrive, container } = await stage(t, [room('Perdida', { asks: [ask(7, 'ana', '¿SQLite o Postgres?')] })]);
  await typeInto(one<HTMLTextAreaElement>('textarea'), 'SQLite');
  net.next.push(CUT);
  await click(named('Responder y cerrar'));
  const [lost] = net.sent.splice(0);
  await arrive(room('Perdida'));
  assert.equal(one('.unsent-reply p').textContent, 'Perdida · Envío sin confirmar: puede que haya llegado. Si lo reintentás, no se duplica.');
  await click(named('Reintentar'));
  assert.deepEqual(net.sent[0], lost);
  assert.equal(container.querySelector('.unsent-reply'), null);
});

test('mientras se cierra un pedido sin responder, no se puede escribir ni mandar la respuesta', async (t) => {
  const { click } = patient(t);
  const net = network(t);
  const { one, named, alerts } = await stage(t, [room('Cierre', { asks: [ask(7, 'ana', '¿SQLite o Postgres?')] })]);
  await typeInto(one<HTMLTextAreaElement>('textarea'), 'SQLite');
  const slow = held();
  net.next.push(slow.answer);
  await click(named('Listo, sin responder'));
  assert.ok(one<HTMLTextAreaElement>('textarea').readOnly);
  await click(named('Responder y cerrar'));
  assert.deepEqual(net.calls(), ['POST /api/rooms/Cierre/asks/done']);
  slow.release(CUT);
  await settled();
  await settled();
  assert.equal(alerts().length, 1);
  assert.equal(one<HTMLTextAreaElement>('textarea').value, 'SQLite');
});

test('al aplicar lo último desde la tarjeta se olvida el mensaje del commit que no se hizo', async (t) => {
  const { click } = patient(t);
  const net = network(t, view([file('a.ts')]));
  const { named } = await chatStage(t, room('Uno', { pendingChanges: 1 }));
  writeCommitDrafts('Uno', { draft: { text: 'fix: lo viejo', over: null }, replaced: null });
  net.next.push(answer(view([])));
  await click(named('Aplicar a mi carpeta'));
  assert.equal(readCommitDrafts('Uno').draft, null);
});

test('un cambio chico se aplica desde la charla, y uno que llegó después no se aplica sin verlo', async (t) => {
  const speak = following(t);
  const { click } = patient(t);
  const net = network(t, view([file('a.ts')]));
  const { title, buttons, named, one, did, arrive } = await chatStage(t, room('Uno', { pendingChanges: 1 }));
  assert.equal(title(), '1 archivo para aplicar');
  assert.deepEqual(buttons(), ['Aplicar a mi carpeta', 'Aplicar y commitear…', 'Pedir ajuste', 'Descartar']);
  await speak('en');
  assert.deepEqual(buttons(), ['Apply to my folder', 'Apply and commit…', 'Ask for a fix', 'Discard']);
  await speak('es');
  assert.match(one('.diff').textContent!, /b$/);

  net.now = view([file('a.ts', { after: 'c\n' })], 't2');
  await arrive(room('Uno', { pendingChanges: 1, repoVersion: 2 }));
  assert.match(one('.diff').textContent!, /b$/);
  assert.match(one('.turn-body > [role="status"]').textContent!, /^El cambio se modificó mientras lo mirabas\./);
  assert.ok(named('Aplicar a mi carpeta').disabled);
  await click(named('Aplicar a mi carpeta'));
  assert.deepEqual(net.calls(), []);

  await press(named('Ver el nuevo'));
  assert.match(one('.diff').textContent!, /c$/);
  await press(named('Aplicar a mi carpeta'));
  assert.deepEqual(net.calls(), []);
  await click(named('Aplicar y commitear…'));
  await click(named('Pedir ajuste'));
  assert.deepEqual(did, ['revisar null true', 'Ana a.ts']);
  await click(named('Aplicar a mi carpeta'));
  assert.deepEqual(net.sent, [{ call: 'POST /api/rooms/Uno/changes/apply', body: { token: 't2' } }]);
});

test('descartar desde la tarjeta se confirma, y Escape vuelve al botón', async (t) => {
  const { click } = patient(t);
  const net = network(t, view([file('a.ts')]));
  const { buttons, named } = await chatStage(t, room('Uno', { pendingChanges: 1 }));
  await click(named('Descartar'));
  assert.deepEqual(buttons(), ['Sí, descartar', 'Volver']);
  assert.ok(document.activeElement === named('Volver'));
  await act(async () => void named('Volver').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await settled();
  assert.ok(document.activeElement === named('Descartar'));
  await click(named('Descartar'));
  await click(named('Sí, descartar'));
  assert.deepEqual(net.calls(), ['POST /api/rooms/Uno/changes/discard']);
});

test('lo que hay que mirar bien se lista con su motivo y se abre en la revisión', async (t) => {
  const many = [file('package.json', { sensitive: true }), ...Array.from({ length: 6 }, (_, index) => file(`src/${index}.ts`))];
  network(t, view(many));
  const { container, buttons, named, did } = await chatStage(t, room('Uno', { pendingChanges: 7 }));
  assert.deepEqual([...container.querySelectorAll('.turn-files li')].map(({ textContent }) => textContent), ['package.jsonLo usan otras herramientas', 'src/0.ts', 'src/1.ts', 'src/2.ts', 'src/3.ts']);
  assert.equal(container.querySelector('.turn-files + .muted')!.textContent, 'y 2 archivos más');
  assert.deepEqual(buttons(), ['Revisar']);
  await press(named('Revisar'));
  assert.deepEqual(did, ['revisar null false']);
});

test('el pedido de permiso dice qué va a correr, no se acepta sin haber leído los cambios, y se puede rechazar igual', async (t) => {
  const speak = following(t);
  const { click } = patient(t);
  const net = network(t, view([file('src/a.ts'), file('package.json', { sensitive: true })]));
  const { container, one, named, alerts, arrive, did } = await chatStage(t, room('Uno', { run: request() }));
  const about = () => [...container.querySelectorAll('.turn-body > p, .turn-body li')].map(({ textContent }) => textContent);
  assert.equal(one('.run-requested').textContent, 'npm test');
  assert.deepEqual(about(), [
    'Motivo: ver si anda', 'Corre en una copia de tu carpeta como está ahora, más estos cambios:', 'src/a.ts', 'package.json · puede cambiar lo que se ejecuta: revisalo bien',
    'Corre con tu usuario: puede acceder a tus archivos y a internet.',
  ]);
  await speak('en');
  assert.deepEqual(about()[1], 'It runs in a copy of your folder as it is now, plus these changes:');
  await speak('es');
  await press(named('Ver cambios'));
  assert.deepEqual(did, ['revisar r1 false']);

  for (const code of ['run_request_gone', 'changes_stale'] as const) {
    net.next.push(coded(409, code));
    await click(named('Correr'));
    assert.equal(alerts().length, 1);
  }
  assert.deepEqual(net.calls(), Array(2).fill('POST /api/rooms/Uno/runs/r1/approve'));

  await arrive(room('Uno', { repoVersion: 2, run: request() }));
  assert.ok(named('Correr').disabled);
  await click(named('Rechazar'));
  assert.deepEqual(net.calls(), ['POST /api/rooms/Uno/runs/r1/reject']);
});

test('si no se pudieron leer los cambios, el comando no se acepta hasta volver a intentar', async (t) => {
  const net = network(t);
  let fails = true;
  const answering = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => (fails && !init?.method ? answer({ message: 'No anda.' }, 500)() : answering(url, init)));
  const { named, alerts, one } = await chatStage(t, room('Uno', { run: request() }));
  assert.deepEqual([named('Correr').disabled, alerts()], [true, ['No se pudieron leer los cambios. No anda.']]);
  fails = false;
  await comeBack();
  assert.ok(!named('Correr').disabled);
  assert.match(one('.turn-body').textContent!, /No hay cambios pendientes\./);
  assert.deepEqual(net.calls(), []);
});
