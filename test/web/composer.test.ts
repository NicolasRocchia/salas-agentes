import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement } from 'react';
import type { Room } from '../../src/shared/types.ts';
import { mount, settled, web } from './mount.ts';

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
    assert.equal(`${method} ${url}`, 'POST /api/rooms/sala/attachments');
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

async function composerWith(t: TestContext, names: string[]) {
  const uploads = network(t);
  const mounted = await mount(
    t,
    createElement(Composer, { room, compact: false, prepared: [], onPreparedUsed() {}, greeting: null, onGreetingUsed() {}, onSend() {} }),
  );
  const { container } = mounted;
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: names.map((name) => new File(['x'], name, { type: 'image/png' })), configurable: true });
  await act(() => input.dispatchEvent(new window.Event('change', { bubbles: true })));
  return {
    ...mounted,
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

test('al salir de la sala se cortan las subidas en curso', async (t) => {
  const { unmount, uploads } = await composerWith(t, ['a.png', 'b.png']);
  await unmount();
  assert.deepEqual(uploads.map(({ signal }) => signal.aborted), [true, true]);
});
