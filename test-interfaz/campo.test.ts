import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeBrowser, eventually, isFocused, openSalas } from './setup.ts';

after(closeBrowser);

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

test('si el envío falla, el texto queda y el reintento no lo duplica', async (t) => {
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
  await page.getByRole('alert').filter({ hasText: 'Tu texto sigue acá.' }).waitFor();
  assert.equal(await page.locator('#message').inputValue(), 'una sola vez');
  await page.locator('#message').press('Enter');
  await eventually(async () => assert.equal(await page.locator('#message').inputValue(), ''));
  assert.deepEqual(bodies(id), ['una sola vez']);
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
