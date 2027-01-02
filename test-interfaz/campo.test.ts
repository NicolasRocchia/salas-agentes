import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeBrowser, eventually, isFocused, LOW, openSalas, WIDE } from './setup.ts';

after(closeBrowser);

const PICTURE = { name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };

test('un mensaje sale con Enter, se ve en la charla y deja el campo vacío', async (t) => {
  const { newRoom, open, bodies } = await openSalas(t);
  const { id } = newRoom('Pruebas', ['Ana']);
  const page = await open(id);
  await page.locator('#message').pressSequentially('uno');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('dos');
  await page.keyboard.press('Enter');
  await page.locator('article.own', { hasText: 'uno' }).waitFor();
  await eventually(async () => assert.equal(await page.locator('#message').inputValue(), ''));
  assert.deepEqual(bodies(id), ['uno\ndos']);
});

test('Enter apretado no manda el mensaje', async (t) => {
  const { newRoom, open, bodies } = await openSalas(t);
  const { id } = newRoom('Pruebas', ['Ana']);
  const page = await open(id);
  await page.locator('#message').fill('todavía no');
  // El primero se lo lleva otro control: al campo solo le llegan las repeticiones.
  await page.locator('#chat-messages').focus();
  await page.keyboard.down('Enter');
  await page.locator('#message').focus();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.keyboard.type(', ahora');
  await page.keyboard.press('Enter');
  await page.locator('article.own').first().waitFor();
  assert.deepEqual(bodies(id), ['todavía no, ahora']);
});

test('si no se supo si el mensaje llegó, el texto queda y reintentarlo no lo duplica', async (t) => {
  const { newRoom, open, bodies } = await openSalas(t);
  const { id } = newRoom('Pruebas', ['Ana']);
  const page = await open(id);
  // Se guarda, pero la respuesta se pierde.
  await page.route('**/messages', async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await page.locator('#message').fill('una sola vez');
  await page.keyboard.press('Enter');
  await page.getByRole('alert').filter({ hasText: 'Envío sin confirmar' }).waitFor();
  assert.equal(await page.locator('#message').inputValue(), 'una sola vez');
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await eventually(async () => assert.equal(await page.locator('#message').inputValue(), ''));
  assert.deepEqual(bodies(id), ['una sola vez']);
});

test('si archivan la sala justo antes del reintento, al restaurarla sigue sin confirmar y no se duplica', async (t) => {
  const { newRoom, open, bodies, moderator } = await openSalas(t);
  const { id } = newRoom('Pruebas', ['Ana']);
  const page = await open(id);
  await page.route('**/messages', async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await page.locator('#message').fill('una sola vez');
  await page.keyboard.press('Enter');
  const retry = page.getByRole('button', { name: 'Reintentar' });
  await retry.waitFor();
  const refused = page.waitForResponse((response) => response.url().endsWith('/messages') && response.status() === 409);
  await page.route('**/messages', async (route) => {
    moderator.archive(id, true);
    await route.continue();
  }, { times: 1 });
  await retry.click();
  await refused;
  await page.locator('.archived').getByRole('button', { name: 'Restaurar' }).click();
  await retry.waitFor();
  assert.equal(await page.getByText('La sala está archivada').count(), 0);
  await retry.click();
  await eventually(async () => assert.equal(await page.locator('#message').inputValue(), ''));
  assert.deepEqual(bodies(id), ['una sola vez']);
});

test('con la ventana baja, lo que quedó sin confirmar le deja lugar a la charla hasta que se cambia', async (t) => {
  const { newRoom, open } = await openSalas(t);
  const { id } = newRoom('Pruebas', ['Ana', 'Beto', 'Caro', 'Dani', 'Eva']);
  const page = await open(id, { width: 480, height: 480 });
  await page.route('**/messages', (route) => route.abort());
  await page.locator('input[type=file]').setInputFiles([PICTURE]);
  await page.locator('#message').fill('¿llegó?');
  const send = page.getByRole('button', { name: 'Enviar' });
  await eventually(async () => assert.ok(await send.isEnabled()));
  await page.keyboard.press('Enter');
  const discard = page.getByRole('button', { name: 'Descartar' });
  await discard.waitFor();
  const chat = (await page.locator('#chat-messages').boundingBox())!;
  const last = (await discard.boundingBox())!;
  assert.ok(chat.height > 100, `a la charla le quedan ${chat.height} px`);
  assert.ok(last.y + last.height <= 480, 'Descartar no entra en la ventana');

  assert.equal(await send.isVisible(), false);
  await page.locator('#message').pressSequentially('!');
  await eventually(async () => assert.equal(await send.isVisible(), true));
});

test('al volver a una sala mientras sale un mensaje, el campo espera y se vacía, y lo que se escribe después no se pierde', async (t) => {
  const { newRoom, open, bodies } = await openSalas(t);
  const a = newRoom('Sala A', ['Ana']);
  const b = newRoom('Sala B', ['Beto']);
  const page = await open(a.id);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/messages', async (route) => {
    await held;
    await route.continue();
  }, { times: 1 });
  await page.locator('#message').fill('primero');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /^Sala B/ }).click();
  await page.getByRole('heading', { name: 'Sala B' }).waitFor();
  await page.getByRole('button', { name: /^Sala A/ }).click();
  await page.getByRole('heading', { name: 'Sala A' }).waitFor();
  const field = async () => [await page.locator('#message').inputValue(), await page.locator('#message').isEditable()];
  assert.deepEqual(await field(), ['primero', false]);
  release();
  await eventually(async () => assert.deepEqual(await field(), ['', true]));
  await page.locator('#message').fill('segundo');
  await page.getByRole('button', { name: /^Sala B/ }).click();
  await page.getByRole('heading', { name: 'Sala B' }).waitFor();
  await page.getByRole('button', { name: /^Sala A/ }).click();
  await eventually(async () => assert.equal(await page.locator('#message').inputValue(), 'segundo'));
  assert.deepEqual(bodies(a.id), ['primero']);
  assert.deepEqual(bodies(b.id), []);
});

test('con la ventana baja, al buscar el campo le deja su lugar a la charla, y Escape lo trae con lo escrito y el foco', async (t) => {
  const { newRoom, open } = await openSalas(t);
  const { id } = newRoom('Pruebas', ['Ana']);
  const page = await open(id, LOW);
  const visible = async () => [await page.locator('#message').isVisible(), await page.locator('.composer-folded').isVisible()];
  await page.locator('#message').fill('a medias');
  await page.keyboard.press('Control+f');
  await page.locator('.composer-folded', { hasText: 'Borrador' }).waitFor();
  assert.deepEqual(await visible(), [false, true]);
  await page.keyboard.press('Escape');
  await eventually(async () => assert.ok(await isFocused(page, '#message')));
  assert.equal(await page.locator('#message').inputValue(), 'a medias');

  await page.setViewportSize(WIDE);
  await page.keyboard.press('Control+f');
  await page.locator('.room-search').waitFor();
  assert.deepEqual(await visible(), [true, false]);
});

test('la lista de agentes se elige con el teclado y no manda el mensaje', async (t) => {
  const { newRoom, open, bodies } = await openSalas(t);
  const { id } = newRoom('Pruebas', ['Ana', 'Beto']);
  const page = await open(id);
  await page.locator('#message').pressSequentially('@');
  await page.getByRole('option').nth(1).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await eventually(async () => assert.equal((await page.locator('#message').inputValue()).trim(), '@Beto'));
  assert.ok(await isFocused(page, '#message'));
  assert.deepEqual(bodies(id), []);
});
