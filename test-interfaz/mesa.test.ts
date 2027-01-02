import assert from 'node:assert/strict';
import { after, test, type TestContext } from 'node:test';
import type { Page } from 'playwright-core';
import { closeBrowser, eventually, isFocused, openSalas } from './setup.ts';

after(closeBrowser);

async function withMesa(t: TestContext) {
  const salas = await openSalas(t);
  const room = salas.newRoom('Pruebas', ['Ana']);
  const { rooms } = salas;
  rooms.postMessage({ roomId: room.id, author: 'human', body: '@Ana hola', clientId: 'hola' });
  rooms.postMessage({ roomId: room.id, author: room.ids[0]!, body: 'Hola, ya leído.' });
  const page = await salas.open(room.id);
  await page.locator('article', { hasText: 'ya leído' }).waitFor();
  await page.getByRole('button', { name: 'Más acciones' }).click();
  await page.getByRole('button', { name: 'Conectar con otras salas' }).click();
  await page.getByRole('button', { name: 'Crear una mesa' }).click();
  await page.locator('#metasala-message').waitFor();
  return { ...salas, ...room, page };
}

const tab = (page: Page, name: 'Sala' | 'Mesa') => page.locator('.chat-tabs').getByRole('tab', { name: new RegExp(`^${name}`) });

test('al crear una mesa se cierra el diálogo, queda Mesa a la vista y Sala no dice Nuevo', async (t) => {
  const { page } = await withMesa(t);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(await tab(page, 'Mesa').getAttribute('aria-selected'), 'true');
  assert.equal((await tab(page, 'Sala').innerText()).trim(), 'Sala');
});

test('cada pestaña guarda su borrador y lo de la sala no pasa a la mesa', async (t) => {
  const { page } = await withMesa(t);
  await page.locator('#metasala-message').fill('para la mesa');
  await tab(page, 'Sala').click();
  assert.equal(await page.locator('#message').inputValue(), '');
  assert.match(await tab(page, 'Mesa').innerText(), /Borrador/);
  await page.locator('#message').fill('para la sala');
  await tab(page, 'Mesa').click();
  assert.equal(await page.locator('#metasala-message').inputValue(), 'para la mesa');
});

test('un pedido que se ve desde Mesa lleva a Sala, y la mención que prepara Responder se usa una sola vez', async (t) => {
  const { page, rooms, id, ids, bodies } = await withMesa(t);
  rooms.postMessage({ roomId: id, author: ids[0]!, body: 'Tengo dos.', ask: 'Elegir A o B' });
  await page.locator('button.your-turn').click();
  await page.getByRole('button', { name: 'Ver el mensaje' }).click();
  await page.getByRole('button', { name: 'Responder a Ana' }).click();
  await eventually(async () => {
    assert.equal(await tab(page, 'Sala').getAttribute('aria-selected'), 'true');
    assert.ok(await isFocused(page, '#message'));
    assert.equal((await page.locator('#message').inputValue()).trim(), '@Ana,');
  });
  await page.keyboard.type('la A');
  await page.keyboard.press('Enter');
  await eventually(async () => assert.equal(await page.locator('#message').inputValue(), ''));
  assert.deepEqual(bodies(id).slice(1), ['@Ana, la A']);
  await tab(page, 'Mesa').click();
  await tab(page, 'Sala').click();
  assert.equal(await page.locator('#message').inputValue(), '');
});

test('lo que se edita de una propuesta es lo que se manda desde Te toca', async (t) => {
  const { page, rooms, id, ids } = await withMesa(t);
  rooms.setSpokesperson(id, ids[0]!);
  rooms.proposeRaise(id, ids[0]!, 'Texto original');
  const chat = page.locator('#chat-messages');
  const queue = page.locator('.inbox-view');
  await chat.getByRole('button', { name: /^Editar la propuesta/ }).click();
  await chat.getByLabel('Texto de la propuesta de Ana').fill('Texto ajustado');
  await page.keyboard.press('Control+j');
  await eventually(async () => assert.equal(await queue.getByLabel('Texto de la propuesta de Ana').inputValue(), 'Texto ajustado'));
  await page.waitForTimeout(700);
  await queue.getByRole('button', { name: /^Enviar a la mesa la propuesta/ }).click();
  await eventually(() => assert.ok(rooms.eventsSince(id, 0).some(({ type, body }) => type === 'raise' && body === 'Texto ajustado')));
});

test('al crear una mesa con el canal en vivo demorado, la pestaña Mesa queda elegida igual', async (t) => {
  const { newRoom, open } = await openSalas(t);
  const { id } = newRoom('Pruebas', ['Ana']);
  let delay = 0;
  const page = await open(id, undefined, (page) =>
    page.routeWebSocket('**/ws', (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => void setTimeout(() => socket.send(message), delay));
    }),
  );
  await page.getByRole('button', { name: 'Más acciones' }).click();
  await page.getByRole('button', { name: 'Conectar con otras salas' }).click();
  delay = 500;
  await page.getByRole('button', { name: 'Crear una mesa' }).click();
  await tab(page, 'Mesa').waitFor();
  await eventually(async () => assert.equal(await tab(page, 'Mesa').getAttribute('aria-selected'), 'true'));
  await eventually(async () => assert.equal(await page.locator('dialog[open]').count(), 0));
});
