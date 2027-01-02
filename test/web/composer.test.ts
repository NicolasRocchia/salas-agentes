import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { Room } from '../../src/shared/types.ts';
import { following, mount, outline, readable, settled, typeInto, web } from './mount.ts';

const { Composer } = await web<typeof import('../../src/web/Composer.tsx')>('Composer.tsx');

const room = {
  id: 'sala',
  name: 'Sala',
  status: 'idle',
  paused: false,
  rules: { responders: 'mentioned', maxAgentMessagesPerRound: 3, unlimited: false, metasalaLiftsLimit: false },
  participants: [{ id: 'human', name: 'Vos', adapter: 'human', model: null, color: null, muted: false, role: null }],
  colors: {},
  turn: null,
  blind: null,
  queue: [],
  run: null,
  asks: [],
  raises: [],
} as unknown as Room;

interface Upload {
  signal: AbortSignal;
  answer: (response: Response) => void;
  fail: (error: Error) => void;
}

const cut = () => new DOMException('La subida se cortó.', 'AbortError');

// Como en un navegador: cortar la señal rechaza el pedido y, si la respuesta ya había empezado a llegar, la lectura de su cuerpo.
function network(t: TestContext) {
  const uploads: Upload[] = [];
  t.mock.method(globalThis, 'fetch', (url: string, { method, signal }: { method: string; signal: AbortSignal }) => {
    assert.match(`${method} ${url}`, /^POST \/api\/rooms\/[^/]+\/attachments$/);
    return new Promise<Response>((answer, fail) => {
      if (signal.aborted) return fail(cut());
      signal.addEventListener('abort', () => fail(cut()));
      uploads.push({ signal, answer, fail });
    });
  });
  return uploads;
}

const stillArriving = (signal: AbortSignal, status: number) =>
  new Response(new ReadableStream({ start: (body) => signal.addEventListener('abort', () => body.error(cut())) }), { status });

const stored = (id: string) => Response.json({ id, mime: 'image/png', bytes: 1 }, { status: 201 });

async function composerWith(t: TestContext, names: string[], inRoom = room, compact = false) {
  const uploads = network(t);
  // Las imágenes sin mandar quedan con su sala: cada prueba usa la suya.
  const shown = { ...inRoom, id: crypto.randomUUID() };
  const composer = () => createElement(Composer, { room: shown, compact, takesFocus: true, prepared: [], onPreparedUsed() {}, greeting: null, onGreetingUsed() {}, onSend() {} });
  const mounted = await mount(t, composer());
  const { container } = mounted;
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: names.map((name) => new File(['x'], name, { type: 'image/png' })), configurable: true });
  await act(() => input.dispatchEvent(new window.Event('change', { bubbles: true })));
  return {
    ...mounted,
    composer,
    uploads,
    images: () => [...container.querySelectorAll('.composer-images img')].map((image) => image.getAttribute('alt')),
    notice: () => container.querySelector('[role="alert"]')?.textContent ?? null,
    remove: (position: number) => act(() => container.querySelectorAll<HTMLButtonElement>('[aria-label="Quitar imagen"]')[position]!.click()),
  };
}

test('quitar una imagen que está subiendo corta su subida y no deja un aviso', async (t) => {
  const { uploads, images, notice, remove } = await composerWith(t, ['a.png', 'b.png']);
  assert.deepEqual(images(), ['Subiendo imagen', 'Subiendo imagen']);
  const [first, second] = uploads as [Upload, Upload];

  await remove(0);
  first.fail(new TypeError('Failed to fetch'));
  await settled();
  assert.equal(notice(), null);
  assert.deepEqual(images(), ['Subiendo imagen']);
  assert.deepEqual([first.signal.aborted, second.signal.aborted], [true, false]);

  second.answer(stored('b'));
  await settled();
  assert.deepEqual(images(), ['Imagen para enviar']);
  assert.equal(notice(), null);
});

test('quitar una imagen que el servidor ya estaba rechazando tampoco deja un aviso', async (t) => {
  const { uploads, images, notice, remove } = await composerWith(t, ['a.png']);
  const [upload] = uploads as [Upload];
  upload.answer(stillArriving(upload.signal, 413));
  await settled();
  assert.deepEqual(images(), ['Subiendo imagen']);

  await remove(0);
  await settled();
  assert.equal(notice(), null);
  assert.deepEqual(images(), []);
});

test('quitar una imagen no calla la falla de otra', async (t) => {
  const { uploads, images, notice, remove } = await composerWith(t, ['a.png', 'b.png']);
  const [first, second] = uploads as [Upload, Upload];

  await remove(1);
  first.fail(new TypeError('Failed to fetch'));
  await settled();
  assert.deepEqual([first.signal.aborted, second.signal.aborted], [false, true]);
  assert.deepEqual(images(), []);
  assert.equal(notice(), 'No se pudo subir la imagen. Tu texto sigue acá.');
});

test('terminar una subida no le quita el corte a las demás', async (t) => {
  const { uploads, images, notice, remove } = await composerWith(t, ['a.png', 'b.png']);
  const [first, second] = uploads as [Upload, Upload];
  first.answer(stored('a'));
  await settled();
  assert.deepEqual(images(), ['Imagen para enviar', 'Subiendo imagen']);

  await remove(1);
  second.fail(new TypeError('Failed to fetch'));
  await settled();
  assert.equal(second.signal.aborted, true);
  assert.equal(notice(), null);
  assert.deepEqual(images(), ['Imagen para enviar']);
});

test('una imagen que ya subió también se puede quitar', async (t) => {
  const { uploads, images, remove } = await composerWith(t, ['a.png']);
  uploads[0]!.answer(stored('a'));
  await settled();
  assert.deepEqual(images(), ['Imagen para enviar']);

  await remove(0);
  assert.deepEqual(images(), []);
});

test('una subida que falla con la imagen todavía en el campo sí avisa', async (t) => {
  const { uploads, images, notice } = await composerWith(t, ['a.png']);
  uploads[0]!.fail(new TypeError('Failed to fetch'));
  await settled();
  assert.deepEqual(images(), []);
  assert.equal(notice(), 'No se pudo subir la imagen. Tu texto sigue acá.');
});

test('si el servidor rechaza la imagen, el aviso dice por qué', async (t) => {
  const { uploads, images, notice } = await composerWith(t, ['a.png']);
  uploads[0]!.answer(Response.json({ message: 'La imagen está dañada o incompleta.', code: 'image_damaged' }, { status: 415 }));
  await settled();
  assert.deepEqual(images(), []);
  assert.equal(notice(), 'La imagen está dañada o incompleta. Tu texto sigue acá.');
});

const agent = (name: string, over: object = {}) => ({ id: name, name, adapter: 'codex', model: null, color: null, muted: false, role: null, ...over });
const notListening = { adapter: 'external', presence: { waiting: false, lastContactAt: null } };
const roomWith = (...agents: object[]) => ({ ...room, participants: [...room.participants, ...agents] }) as unknown as Room;

const picturesIn = (container: Element) => [...container.querySelectorAll('.composer-images img')].map((image) => image.getAttribute('alt'));
const blindIn = (container: Element) => container.querySelector<HTMLInputElement>('.chip.blind input')!;

test('al volver a la sala siguen las imágenes sin mandar, también la que estaba subiendo, y A ciegas', async (t) => {
  const { container, unmount, uploads, composer } = await composerWith(t, ['a.png', 'b.png'], roomWith(agent('Ana'), agent('Beto')));
  await act(() => blindIn(container).click());
  uploads[0]!.answer(stored('a'));
  await settled();
  await unmount();
  uploads[1]!.answer(stored('b'));
  await settled();

  const back = await mount(t, composer());
  assert.deepEqual([picturesIn(back.container), blindIn(back.container).checked], [['Imagen para enviar', 'Imagen para enviar'], true]);

  const other = await composerWith(t, [], roomWith(agent('Ana'), agent('Beto')));
  assert.deepEqual([other.images(), blindIn(other.container).checked], [[], false]);
});

const noticeIn = (root: ParentNode) => [...root.querySelectorAll('[role="alert"]')].flatMap((each) => outline(each));
const UNCONFIRMED = [
  'div.failed[role="alert"]',
  '  p.error "Envío sin confirmar: puede que haya llegado. Si lo reintentás, no se duplica."',
  '  div.failed-actions',
  '    button.secondary[type="submit"] "Reintentar"',
  '    button.plain[type="button"] "Descartar"',
];
const REFUSED = 'p.error[role="alert"] "Primero tiene que terminar la ronda a ciegas. Tu texto sigue acá."';

async function backBeforeAnswer(t: TestContext) {
  t.after(() => localStorage.clear());
  const { container, unmount, uploads, composer } = await composerWith(t, ['a.png'], roomWith(agent('Ana'), agent('Beto')));
  await typeInto(container.querySelector('textarea')!, 'Hola');
  await act(() => blindIn(container).click());
  uploads[0]!.answer(stored('a'));
  await settled();
  const sent: { body: string; answer: (response: Response) => void; fail: (error: Error) => void }[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, { body }: { body: string }) => new Promise<Response>((answer, fail) => sent.push({ body, answer, fail })));
  const send = (root: ParentNode) => act(() => root.querySelector('form')!.requestSubmit());
  await send(container);
  await unmount();
  const { container: back, unmount: leave } = await mount(t, composer());
  const field = back.querySelector('textarea')!;
  return {
    back,
    field,
    leave,
    composer,
    sent,
    ids: () => sent.map(({ body }) => JSON.parse(body).clientId as string),
    lose: async () => {
      sent.at(-1)!.fail(new TypeError('Failed to fetch'));
      await settled();
    },
    refuse: async (code: 'blind_round_running' | 'room_archived' = 'blind_round_running') => {
      sent.at(-1)!.answer(Response.json(refusal(409, code).problem, { status: 409 }));
      await settled();
    },
    press: (text: string) => act(() => [...back.querySelectorAll('button')].find((button) => button.textContent === text)!.click()),
    send: () => send(back),
    written: () => [field.value, picturesIn(back), blindIn(back).checked],
    locked: () => [field.readOnly, blindIn(back).disabled, back.querySelector<HTMLButtonElement>('[aria-label="Quitar imagen"]')?.disabled],
  };
}

test('si se vuelve a la sala antes de que termine el envío, el mensaje espera como estaba y después el campo queda vacío', async (t) => {
  const { sent, send, written, locked } = await backBeforeAnswer(t);
  assert.deepEqual([written(), locked()], [['Hola', ['Imagen para enviar'], true], [true, true, true]]);
  await send();
  assert.equal(sent.length, 1);

  sent[0]!.answer(Response.json({}));
  await settled();
  assert.deepEqual([written(), locked()], [['', [], false], [false, false, undefined]]);
});

test('si no se supo si el mensaje llegó, el aviso sigue al volver a la sala, y Reintentar manda el mismo, no otro', async (t) => {
  const { back, field, sent, written, locked, lose, press } = await backBeforeAnswer(t);
  await lose();
  assert.deepEqual([written(), locked()], [['Hola', ['Imagen para enviar'], true], [false, false, false]]);
  assert.deepEqual(noticeIn(back), UNCONFIRMED);

  field.blur();
  await press('Reintentar');
  assert.deepEqual([sent.length, sent[1]!.body, noticeIn(back)], [2, sent[0]!.body, []]);
  assert.equal(document.activeElement, field);
  await lose();
  assert.deepEqual(noticeIn(back), UNCONFIRMED);
  await press('Reintentar');
  sent[2]!.answer(Response.json({}));
  await settled();
  assert.deepEqual([written(), noticeIn(back)], [['', [], false], []]);
});

test('un mensaje sin confirmar sigue sin confirmar aunque se cambie de sala otra vez, y Descartar vacía el campo', async (t) => {
  const { back, leave, composer, lose } = await backBeforeAnswer(t);
  await lose();
  assert.deepEqual(noticeIn(back), UNCONFIRMED);
  await leave();
  const { container } = await mount(t, composer());
  assert.deepEqual(noticeIn(container), UNCONFIRMED);

  const field = container.querySelector('textarea')!;
  await act(() => [...container.querySelectorAll('button')].find(({ textContent }) => textContent === 'Descartar')!.click());
  assert.deepEqual([field.value, picturesIn(container), noticeIn(container)], ['', [], []]);
  assert.equal(document.activeElement, field);
});

test('si se cambia lo que quedó sin confirmar, sale como otro mensaje; si vuelve a ser igual, es el mismo', async (t) => {
  const { back, field, ids, send, lose } = await backBeforeAnswer(t);
  await lose();
  await typeInto(field, 'Hola a todos');
  assert.deepEqual(noticeIn(back), []);
  await typeInto(field, 'Hola');
  assert.deepEqual(noticeIn(back), UNCONFIRMED);
  await act(() => blindIn(back).click());
  assert.deepEqual(noticeIn(back), []);

  await send();
  const [first, second] = ids();
  assert.notEqual(second, first);
});

test('si Salas rechaza el mensaje, dice por qué sin ofrecer repetirlo, y el que sigue es otro', async (t) => {
  const { back, ids, send, refuse } = await backBeforeAnswer(t);
  await refuse();
  assert.deepEqual(noticeIn(back), [REFUSED]);
  await send();
  const [first, second] = ids();
  assert.notEqual(second, first);
});

test('un rechazo posterior no dice qué pasó con el primer envío: sigue sin confirmar y repetirlo es el mismo mensaje', async (t) => {
  const { back, field, ids, send, press, lose, refuse, written } = await backBeforeAnswer(t);
  await lose();
  await press('Reintentar');
  await refuse();
  assert.deepEqual(noticeIn(back), [...UNCONFIRMED, REFUSED]);

  await typeInto(field, 'Hola a todos');
  await send();
  await refuse();
  assert.deepEqual(noticeIn(back), [REFUSED]);
  await typeInto(field, 'Hola');
  await press('Reintentar');
  const [first, retried, other, last] = ids();
  assert.deepEqual([retried, last], [first, first]);
  assert.notEqual(other, first);

  await refuse();
  await press('Descartar');
  assert.deepEqual([written(), noticeIn(back)], [['', [], false], []]);
});

test('al volver a una sala restaurada no queda dicho que está archivada', async (t) => {
  const { leave, composer, refuse } = await backBeforeAnswer(t);
  await leave();
  await refuse('room_archived');
  const { container } = await mount(t, composer());
  assert.deepEqual([container.querySelector('textarea')!.value, noticeIn(container)], ['Hola', []]);
});

test('«A ciegas» aparece recién con dos agentes que lance la app, y no se esconde si ya estaba marcado', async (t) => {
  const offered = async (...agents: object[]) => blindIn((await composerWith(t, [], roomWith(...agents))).container) !== null;
  assert.deepEqual([await offered(agent('Ana')), await offered(agent('Ana'), agent('DM', notListening)), await offered(agent('Ana'), agent('Beto', { muted: true }))], [false, false, true]);

  const shown = { ...roomWith(agent('Ana'), agent('Beto')), id: crypto.randomUUID() };
  const composer = (inRoom: Room) =>
    createElement(Composer, { room: inRoom, compact: false, takesFocus: true, prepared: [], onPreparedUsed() {}, greeting: null, onGreetingUsed() {}, onSend() {} });
  const before = await mount(t, composer(shown));
  await act(() => blindIn(before.container).click());
  await before.unmount();
  const after = await mount(t, composer({ ...shown, participants: shown.participants.slice(0, 2) }));
  const { checked, disabled } = blindIn(after.container);
  assert.deepEqual([checked, disabled], [true, false]);
  await act(() => blindIn(after.container).click());
  assert.equal(blindIn(after.container), null);
});

for (const [when, returnsFirst] of [['antes', false], ['después', true]] as const) {
  test(`una subida que falla ${when} de volver a la sala también avisa, una sola vez`, async (t) => {
    const { unmount, uploads, composer } = await composerWith(t, ['a.png']);
    const back = async () => {
      const { container, unmount } = await mount(t, composer());
      return { unmount, notice: () => container.querySelector('[role="alert"]')?.textContent ?? null };
    };
    await unmount();
    const early = returnsFirst ? await back() : null;
    uploads[0]!.fail(new TypeError('Failed to fetch'));
    await settled();
    const { unmount: leave, notice } = early ?? (await back());
    assert.equal(notice(), 'No se pudo subir la imagen. Tu texto sigue acá.');
    await leave();
    assert.equal((await back()).notice(), null);
  });
}

async function writing(t: TestContext, inRoom: Room, draft: string, names: string[] = [], compact = false) {
  t.after(() => localStorage.clear());
  const speak = following(t);
  const composer = await composerWith(t, names, inRoom, compact);
  const field = composer.container.querySelector('textarea')!;
  await typeInto(field, draft);
  return {
    ...composer,
    field,
    read: (selector: string) => readable(composer.container.querySelector(selector)!),
    speak,
  };
}

test('el campo cambia de idioma sin perder lo escrito ni las imágenes', async (t) => {
  const crowded = roomWith(agent('Ana'), agent('Beto', { muted: true }), agent('DM', notListening));
  const { container, field, uploads, speak } = await writing(t, crowded, 'Che @DM, mirá esto', ['a.png', 'b.png']);
  uploads[0]!.answer(stored('a'));
  await settled();
  const inSpanish = [
    'Tu mensaje',
    ...['Imágenes para enviar', 'Imagen para enviar', 'Quitar imagen', '×', 'Subiendo imagen', 'Quitar imagen', '×'],
    'Escribí a la sala…',
    'Le das la palabra a',
    ...['Mencionar a Ana', 'Darle la palabra a Ana. También podés escribir @Ana', 'Ana'],
    ...['Mencionar a Beto', 'Beto está en silencio', 'Beto'],
    ...['Mencionar a DM, le das la palabra', 'Ya le das la palabra. Para quitarla, borrá su @', 'DM', '✓'],
    'Responden sin ver lo que contestan los demás: los que menciones o, si no mencionás a nadie, todos.',
    'Responden sin ver lo que contestan los demás: los que menciones o, si no mencionás a nadie, todos. No está disponible: hacen falta 2 agentes de la app sin silenciar.',
    'A ciegas',
    ...['Adjuntar imágenes PNG, JPEG, WEBP o GIF, hasta 4 de 5 MB. También podés pegarlas o arrastrarlas.', 'Imagen'],
    ...['Esperá a que terminen de subir las imágenes', 'Enviar'],
    'A ciegas no está disponible: hacen falta 2 agentes de la app sin silenciar.',
    ...['Enter', 'envía', '·', 'Shift', 'Enter', 'agrega una línea'],
    'DM no está escuchando. Si no contesta, pedile en su chat que vuelva a leer la sala.',
  ];
  // El inventario no mira los espacios entre un texto y un elemento: en las teclas se comparan aparte.
  const keys = () => container.querySelector('.keys')!.textContent;
  assert.deepEqual(readable(container), inSpanish);
  assert.equal(keys(), 'Enter envía · Shift Enter agrega una línea');

  await speak('en');
  assert.deepEqual(readable(container), [
    'Your message',
    ...['Images to send', 'Image to send', 'Remove image', '×', 'Uploading image', 'Remove image', '×'],
    'Write to the room…',
    "You're giving the floor to",
    ...['Mention Ana', 'Give the floor to Ana. You can also type @Ana', 'Ana'],
    ...['Mention Beto', 'Beto is muted', 'Beto'],
    ...["Mention DM. You're giving it the floor.", "You're already giving it the floor. To take it back, delete its @mention", 'DM', '✓'],
    "Agents answer without seeing each other's replies: the ones you mention or, if you mention nobody, all of them.",
    "Agents answer without seeing each other's replies: the ones you mention or, if you mention nobody, all of them. Not available: at least 2 unmuted agents launched by the app are required.",
    'Blind answers',
    ...['Attach PNG, JPEG, WEBP or GIF images: up to 4, 5 MB each. You can also paste or drag them in.', 'Image'],
    ...['Wait for the images to finish uploading', 'Send'],
    "Blind answers aren't available: at least 2 unmuted agents launched by the app are required.",
    ...['Enter', 'sends', '·', 'Shift', 'Enter', 'adds a line'],
    "DM isn't listening. If it doesn't answer, ask it in its chat to read the room again.",
  ]);
  assert.equal(keys(), 'Enter sends · Shift Enter adds a line');
  assert.equal(field.value, 'Che @DM, mirá esto');

  await speak('es');
  assert.deepEqual(readable(container), inSpanish);
  assert.equal(keys(), 'Enter envía · Shift Enter agrega una línea');
  assert.equal(field.value, 'Che @DM, mirá esto');
});

test('la lista de agentes abierta también cambia de idioma', async (t) => {
  const { field, read, speak } = await writing(t, roomWith(agent('Ana'), agent('Beto', { muted: true })), 'Che @');
  assert.deepEqual(read('[role="listbox"]'), ['Agentes', 'Ana', 'Beto', 'en silencio']);
  assert.deepEqual(read('[type="submit"]'), ['Enter envía. Shift+Enter agrega una línea.', 'Enviar']);

  await speak('en');
  assert.deepEqual(read('[role="listbox"]'), ['Agents', 'Ana', 'Beto', 'muted']);
  assert.deepEqual(read('[type="submit"]'), ['Enter sends. Shift+Enter adds a line.', 'Send']);
  assert.equal(field.value, 'Che @');
});

test('a ciegas se explica en el idioma de la pantalla', async (t) => {
  const { container, read, speak } = await writing(t, roomWith(agent('Ana'), agent('Beto'), agent('DM', notListening)), 'Che');
  const help = 'Responden sin ver lo que contestan los demás: los que menciones o, si no mencionás a nadie, todos.';
  assert.deepEqual(read('.chip.blind'), [help, help, 'A ciegas']);
  assert.deepEqual(read('.hint span'), []);

  await act(() => container.querySelector<HTMLInputElement>('.chip.blind input')!.click());
  assert.deepEqual(read('.audience'), [
    'Le das la palabra a',
    ...['Mencionar a Ana, le das la palabra', 'A ciegas responden todos los agentes de la app', 'Ana', '✓'],
    ...['Mencionar a Beto, le das la palabra', 'A ciegas responden todos los agentes de la app', 'Beto', '✓'],
    ...['Mencionar a DM', 'A ciegas responden solo los agentes de la app', 'DM'],
  ]);
  assert.deepEqual(read('.hint span'), ['A ciegas: responden sin ver lo que contestan los demás.']);

  await speak('en');
  assert.deepEqual(read('.audience'), [
    "You're giving the floor to",
    ...["Mention Ana. You're giving it the floor.", 'In a blind round, all agents launched by the app answer', 'Ana', '✓'],
    ...["Mention Beto. You're giving it the floor.", 'In a blind round, all agents launched by the app answer', 'Beto', '✓'],
    ...['Mention DM', 'In a blind round, only agents launched by the app answer', 'DM'],
  ]);
  assert.deepEqual(read('.hint span'), ["Blind answers: agents don't see each other's replies."]);
});

test('en poco lugar, el resumen de a quién le das la palabra también cambia de idioma', async (t) => {
  const everyone = { ...roomWith(agent('Ana'), agent('Beto'), agent('Caro'), agent('Dora')), rules: { ...room.rules, responders: 'all' } } as unknown as Room;
  const { read, speak } = await writing(t, everyone, 'Che', [], true);
  assert.deepEqual(read('.audience'), ['Ana, Beto, Caro y Dora', 'Le das la palabra a Ana, Beto y 2 más']);

  await speak('en');
  assert.deepEqual(read('.audience'), ['Ana, Beto, Caro, and Dora', "You're giving the floor to Ana, Beto, and 2 more"]);

  await speak('es');
  assert.deepEqual(read('.audience'), ['Ana, Beto, Caro y Dora', 'Le das la palabra a Ana, Beto y 2 más']);
});
