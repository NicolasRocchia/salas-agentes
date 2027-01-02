import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setLanguage, texts } from '../src/shared/texts/index.ts';
import { Failure, fetchRooms, pickFolder, postMessage, Refusal, tell, uploadImage } from '../src/web/api.ts';
import { shown, type Kept } from '../src/web/useProblem.ts';

const JSON_TYPE = 'application/json';
const answers = (t: TestContext, status: number, body: string, type = JSON_TYPE) =>
  t.mock.method(globalThis, 'fetch', async () => new Response(body, { status, headers: { 'Content-Type': type } }));
const caught = (work: () => Promise<unknown>): Promise<unknown> =>
  work().then(
    () => assert.fail('El pedido tenía que fallar.'),
    (error: unknown) => error,
  );
const message = { body: 'hola', clientId: 'a', blind: false, attachments: [] };
const inBoth = (error: unknown): [string, string] => {
  setLanguage('es');
  const spanish = tell(texts(), error);
  setLanguage('en');
  const english = tell(texts(), error);
  setLanguage('es');
  return [spanish, english];
};

test('un rechazo conserva el estado, el código y los valores, y se escribe en el idioma de la pantalla', async (t) => {
  t.after(() => setLanguage('es'));
  answers(t, 409, JSON.stringify({ message: 'Ese client_id ya se usó con otro mensaje.', code: 'client_id_reused' }));
  const coded = await caught(() => postMessage('sala', message));
  assert.ok(coded instanceof Refusal);
  assert.equal(coded.status, 409);
  assert.deepEqual(coded.problem, { message: 'Ese client_id ya se usó con otro mensaje.', code: 'client_id_reused' });
  assert.equal(coded.message, 'Ese client_id ya se usó con otro mensaje.');
  assert.deepEqual(inBoth(coded), ['Ese client_id ya se usó con otro mensaje.', 'That client_id was already used with another message.']);

  const rooms = '\n- Plan (un-id)\n- Otra {count} (otro-id)';
  const missing = { message: `No existe esa sala.\nSalas disponibles:${rooms}`, code: 'room_not_found', values: { rooms } };
  answers(t, 404, JSON.stringify(missing));
  const valued = await caught(() => fetchRooms());
  assert.ok(valued instanceof Refusal);
  assert.deepEqual(valued.problem, missing);
  assert.deepEqual(inBoth(valued), [missing.message, `That room doesn't exist.\nAvailable rooms:${rooms}`]);
  answers(t, 404, JSON.stringify({ ...missing, values: { rooms: ['Plan'] } }));
  assert.deepEqual(inBoth(await caught(() => fetchRooms())), [missing.message, missing.message]);

  answers(t, 400, JSON.stringify({ message: 'Un rechazo sin código.' }));
  const plain = await caught(() => postMessage('sala', message));
  assert.ok(plain instanceof Refusal);
  assert.deepEqual(inBoth(plain), ['Un rechazo sin código.', 'Un rechazo sin código.']);

  answers(t, 409, JSON.stringify({ message: 'De una versión más nueva.', code: 'todavia_no_existe', values: { room: 'Plan' } }));
  assert.deepEqual(inBoth(await caught(() => postMessage('sala', message))), ['De una versión más nueva.', 'De una versión más nueva.']);

  for (const code of [['client_id_reused'], { toString: null }, 7, null]) {
    answers(t, 409, JSON.stringify({ message: 'Con un código que no es un texto.', code }));
    assert.deepEqual(inBoth(await caught(() => postMessage('sala', message))), ['Con un código que no es un texto.', 'Con un código que no es un texto.'], JSON.stringify(code));
  }
});

test('un fallo del servidor no pasa por rechazo, con cuerpo de Salas o sin él', async (t) => {
  t.after(() => setLanguage('es'));
  answers(t, 500, JSON.stringify({ message: 'Error interno del servidor.', code: 'internal' }));
  const coded = await caught(() => postMessage('sala', message));
  assert.ok(coded instanceof Failure && !(coded instanceof Refusal));
  assert.equal(coded.status, 500);
  assert.deepEqual(inBoth(coded), ['Error interno del servidor.', 'Internal server error.']);

  answers(t, 502, '<html><body>Bad Gateway</body></html>', 'text/html');
  const foreign = await caught(() => postMessage('sala', message));
  assert.ok(foreign instanceof Failure && !(foreign instanceof Refusal));
  assert.equal(foreign.problem, null);
  assert.equal(foreign.message, 'El servidor respondió 502.');
  assert.deepEqual(inBoth(foreign), ['El servidor respondió 502.', 'The server responded with 502.']);
});

test('el estado decide si fue un rechazo aunque el cuerpo no sea de Salas', async (t) => {
  t.after(() => setLanguage('es'));
  answers(t, 404, '<html><body>Not Found</body></html>', 'text/html');
  const foreign = await caught(() => fetchRooms());
  assert.ok(foreign instanceof Refusal);
  assert.equal(foreign.status, 404);
  assert.deepEqual(inBoth(foreign), ['El servidor respondió 404.', 'The server responded with 404.']);
  for (const body of ['{}', '"texto"', '[1]', '{"message":7}', 'null', '{"message":']) {
    answers(t, 409, body);
    const odd = await caught(() => fetchRooms());
    assert.ok(odd instanceof Refusal, body);
    assert.equal(odd.problem, null, body);
  }
});

const CHANGE_UNANSWERED = ['No hubo respuesta de Salas. Revisá si se hizo antes de repetirlo.', "Salas didn't respond. Check whether it went through before trying again."];
const READ_UNANSWERED = ['No hubo respuesta de Salas. Probá de nuevo.', "Salas didn't respond. Try again."];

test('un pedido sin respuesta no pasa por rechazo ni por fallo del servidor', async (t) => {
  t.after(() => setLanguage('es'));
  const lost = new TypeError('Failed to fetch');
  t.mock.method(globalThis, 'fetch', async () => {
    throw lost;
  });
  assert.equal(await caught(() => postMessage('sala', message)), lost);
  assert.equal(await caught(() => uploadImage('sala', new Blob(['x']), new AbortController().signal)), lost);
  assert.deepEqual(inBoth(lost), CHANGE_UNANSWERED);

  const unread = new TypeError('Failed to fetch');
  const stopped = new DOMException('The user aborted a request.', 'AbortError');
  const thrown: unknown[] = [unread, stopped];
  t.mock.method(globalThis, 'fetch', async () => {
    throw thrown.shift();
  });
  assert.equal(await caught(() => fetchRooms()), unread);
  assert.deepEqual(inBoth(unread), READ_UNANSWERED);
  assert.equal(await caught(() => fetchRooms()), stopped);
  assert.equal(tell(texts(), stopped), 'The user aborted a request.');
  assert.equal(tell(texts(), new TypeError('Cannot read properties of undefined')), 'Cannot read properties of undefined');
  assert.equal(tell(texts(), 'algo que no es un error'), 'algo que no es un error');

  const unpicked = new TypeError('Failed to fetch');
  t.mock.method(globalThis, 'fetch', async () => {
    throw unpicked;
  });
  assert.equal(await caught(() => pickFolder()), unpicked);
  assert.deepEqual(inBoth(unpicked), READ_UNANSWERED);
});

test('una respuesta que se corta mientras llega cuenta como un pedido sin respuesta', async (t) => {
  t.after(() => setLanguage('es'));
  const cutAt = (status: number, error: TypeError) =>
    t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({ start: (controller) => controller.error(error) }), { status }));
  const changed = new TypeError('network error');
  cutAt(201, changed);
  assert.equal(await caught(() => postMessage('sala', message)), changed);
  assert.deepEqual(inBoth(changed), CHANGE_UNANSWERED);

  const uploaded = new TypeError('network error');
  cutAt(201, uploaded);
  assert.equal(await caught(() => uploadImage('sala', new Blob(['x']), new AbortController().signal)), uploaded);
  assert.deepEqual(inBoth(uploaded), CHANGE_UNANSWERED);

  const read = new TypeError('network error');
  cutAt(200, read);
  assert.equal(await caught(() => fetchRooms()), read);
  assert.deepEqual(inBoth(read), READ_UNANSWERED);

  cutAt(409, new TypeError('network error'));
  const refused = await caught(() => postMessage('sala', message));
  assert.ok(refused instanceof Refusal);
  assert.equal(refused.problem, null);
});

test('una respuesta buena con un cuerpo ilegible no es un rechazo ni un pedido sin respuesta', async (t) => {
  answers(t, 201, '{"seq":');
  const unreadable = await caught(() => postMessage('sala', message));
  assert.ok(unreadable instanceof SyntaxError);
  assert.equal(tell(texts(), unreadable), unreadable.message);
});

test('al subir una imagen, un error llega con lo mismo que en cualquier otro pedido', async (t) => {
  t.after(() => setLanguage('es'));
  const { signal } = new AbortController();
  answers(t, 413, JSON.stringify({ message: 'La imagen pasa de 5 MB.', code: 'image_too_large' }));
  const refused = await caught(() => uploadImage('sala', new Blob(['x']), signal));
  assert.ok(refused instanceof Refusal);
  assert.deepEqual(inBoth(refused), ['La imagen pasa de 5 MB.', 'The image is over 5 MB.']);
  answers(t, 500, JSON.stringify({ message: 'Error interno del servidor.', code: 'internal' }));
  const failed = await caught(() => uploadImage('sala', new Blob(['x']), signal));
  assert.ok(failed instanceof Failure && !(failed instanceof Refusal));
  assert.deepEqual(failed.problem, { message: 'Error interno del servidor.', code: 'internal' });
});

test('lo que la pantalla guarda de un problema se escribe en el idioma de cada momento', (t) => {
  t.after(() => setLanguage('es'));
  const own: Kept = { say: ({ composer }) => composer.oneImageTooLarge };
  const counted: Kept = { say: ({ errors }) => errors.too_many_images({ count: 4 }) };
  const refused: Kept = { error: new Refusal(413, { message: 'La imagen pasa de 5 MB.', code: 'image_too_large' }) };
  assert.deepEqual([own, counted, refused].map((kept) => shown(texts(), kept)), ['Una imagen pasa de 5 MB.', 'Hasta 4 imágenes por mensaje.', 'La imagen pasa de 5 MB.']);
  setLanguage('en');
  assert.deepEqual([own, counted, refused].map((kept) => shown(texts(), kept)), ['One of the images is over 5 MB.', 'Up to 4 images per message.', 'The image is over 5 MB.']);
  assert.deepEqual(
    [texts().composer.uploadFailed, texts().composer.unconfirmed, texts().composer.messageFull, texts().welcome.unconfirmed],
    [
      "The image couldn't be uploaded.",
      "Not confirmed: the message may have arrived. If you retry, it won't be duplicated.",
      "It doesn't fit: the message is already at the maximum length.",
      "Salas couldn't confirm that the room was created. Retry.",
    ],
  );
  assert.equal(shown(texts(), ''), '');
});

// @ts-expect-error una frase ya escrita no se guarda: no cambiaría con el idioma
export const writtenAhead: Kept = 'No se pudo enviar. Probá de nuevo.';
