import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { setLanguage } from '../src/shared/texts/index.ts';
import { closeBrowser, eventually, isFocused, NARROW, openSalas } from './setup.ts';

after(closeBrowser);

test('el borrador de cada sala queda en su sala', async (t) => {
  const { newRoom, open } = await openSalas(t);
  const a = newRoom('Sala A', ['Ana']);
  newRoom('Sala B', ['Beto']);
  const page = await open(a.id);
  await page.locator('#message').fill('para A');
  await page.getByRole('button', { name: /^Sala B/ }).click();
  await eventually(async () => assert.equal(await page.locator('#message').inputValue(), ''));
  await page.getByRole('button', { name: /^Sala A/ }).click();
  await eventually(async () => assert.equal(await page.locator('#message').inputValue(), 'para A'));
  await page.reload();
  await eventually(async () => assert.equal(await page.locator('#message').inputValue(), 'para A'));
});

test('la pantalla abre en el idioma de la instalación, y ?idioma= cambia solo lo que muestra esa pestaña', async (t) => {
  t.after(() => setLanguage('es'));
  const { newRoom, open } = await openSalas(t);
  const { id } = newRoom('Sala A');
  setLanguage('en');
  const page = await open(id);
  const shown = async () => [await page.evaluate('document.documentElement.lang'), await page.locator('#message').getAttribute('placeholder')];
  assert.deepEqual(await shown(), ['en', 'Write to the room…']);

  const inSpanish = new URL(page.url());
  inSpanish.searchParams.set('idioma', 'es');
  await page.goto(inSpanish.href);
  await page.locator('#chat-messages').waitFor();
  assert.deepEqual(await shown(), ['es', 'Escribí a la sala…']);

  const other = await open(id);
  assert.equal(await other.locator('#message').getAttribute('placeholder'), 'Write to the room…');
});

test('con la ventana angosta, un aviso de Windows muestra la charla de esa sala', async (t) => {
  const { newRoom, open } = await openSalas(t);
  const a = newRoom('Sala A', ['Ana']);
  const b = newRoom('Sala B', ['Beto']);
  const page = await open(a.id, NARROW);
  await page.locator('[aria-controls="room-list"]').click();
  await page.locator('.side-backdrop').waitFor();
  // El aviso cambia de sala con el hash.
  await page.evaluate(`location.hash = '${b.id}'`);
  await page.getByRole('heading', { name: 'Sala B' }).waitFor();
  await eventually(async () => {
    assert.equal(await page.locator('.side-backdrop').count(), 0);
    assert.ok(await isFocused(page, '#message'));
  });
});

test('con todas las salas archivadas, la pantalla lleva a las archivadas o a crear otra, con el foco ahí', async (t) => {
  const { moderator, newRoom, open } = await openSalas(t);
  const { id } = newRoom('Sala A', ['Ana']);
  moderator.archive(id);
  const page = await open(id, NARROW);
  await page.evaluate("location.hash = ''");
  await page.getByRole('heading', { name: 'No tenés salas abiertas' }).waitFor();
  await page.getByRole('button', { name: 'Ver archivadas' }).click();
  await eventually(async () => assert.ok(await isFocused(page, `#room-${id}`)));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Crear otra sala' }).click();
  await eventually(async () => assert.ok(await isFocused(page, '#room-name')));
});

test('lo que llega con un diálogo abierto no se da por leído hasta cerrarlo', async (t) => {
  const { newRoom, open, rooms } = await openSalas(t);
  const { id, ids } = newRoom('Sala A', ['Ana']);
  const page = await open(id);
  await page.getByRole('button', { name: 'Opciones de Sala A' }).click();
  rooms.postMessage({ roomId: id, author: 'human', body: '@Ana hola', clientId: 'x' });
  rooms.postMessage({ roomId: id, author: ids[0]!, body: 'llegó tapado' });
  await page.locator('article', { hasText: 'llegó tapado' }).waitFor();
  await page.locator('.room-name.unread').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.room-name:not(.unread)').waitFor();
});
