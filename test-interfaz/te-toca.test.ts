import assert from 'node:assert/strict';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { tempDir } from '../test/helpers.ts';
import { closeBrowser, eventually, isFocused, NARROW, openSalas, SETTLED_MS } from './setup.ts';

after(closeBrowser);

async function withAsk(t: Parameters<typeof openSalas>[0]) {
  const salas = await openSalas(t);
  const room = salas.newRoom('Pruebas', ['Ana', 'Beto']);
  const ask = (agent: number, text: string) =>
    salas.rooms.postMessage({ roomId: room.id, author: room.ids[agent]!, body: `Contexto de ${text}.`, ask: text });
  salas.rooms.postMessage({ roomId: room.id, author: 'human', body: '@Ana @Beto hola', clientId: 'hola' });
  return { ...salas, ...room, ask, openAsks: () => salas.rooms.find(room.id).asks.map(({ text }) => text) };
}

test('Responder prepara la mención y deja el foco en el campo', async (t) => {
  const { ask, open, id } = await withAsk(t);
  ask(0, 'Elegir A o B');
  const page = await open(id);
  await page.getByRole('button', { name: 'Responder a Ana' }).click();
  await eventually(async () => {
    assert.equal((await page.locator('#message').inputValue()).trim(), '@Ana,');
    assert.ok(await isFocused(page, '#message'));
  });
});

test('en la cola, un clic apurado no cierra el pedido que se abrió después', async (t) => {
  const { ask, open, id, openAsks } = await withAsk(t);
  ask(0, 'Elegir A o B');
  ask(1, 'Otra cosa');
  const page = await open(id);
  await page.keyboard.press('Control+j');
  const done = page.getByRole('button', { name: 'Listo, sin responder' });
  await done.waitFor();
  await page.waitForTimeout(SETTLED_MS);
  await done.click();
  await page.getByRole('heading', { name: 'Beto te pide: Otra cosa' }).waitFor();
  await done.click();
  await page.getByText('No se tomó el clic').waitFor();
  assert.deepEqual(openAsks(), ['Otra cosa']);
  await page.waitForTimeout(SETTLED_MS);
  await done.click();
  await eventually(() => assert.deepEqual(openAsks(), []));
});

test('responder desde la cola deja un solo mensaje en la sala y cierra el pedido', async (t) => {
  const { ask, open, id, openAsks, rooms } = await withAsk(t);
  ask(0, 'Elegir A o B');
  const page = await open(id);
  await page.keyboard.press('Control+j');
  await page.getByLabel('Tu respuesta a Ana').fill('La A');
  await page.waitForTimeout(SETTLED_MS);
  await page.getByRole('button', { name: 'Responder y cerrar' }).dblclick();
  await eventually(() => assert.deepEqual(openAsks(), []));
  await page.waitForTimeout(SETTLED_MS);
  assert.equal(rooms.eventsSince(id, 0).filter(({ type, body }) => type === 'message' && body === '@Ana, La A').length, 1);
});

test('en la cola, un clic apurado no manda la respuesta que había quedado escrita en el pedido siguiente', async (t) => {
  const { ask, open, id, openAsks, bodies } = await withAsk(t);
  ask(0, 'Elegir A o B');
  ask(1, 'Otra cosa');
  const page = await open(id);
  await page.keyboard.press('Control+j');
  await page.locator('.inbox-row', { hasText: 'Otra cosa' }).click();
  await page.getByLabel('Tu respuesta a Beto').fill('Todavía no');
  await page.locator('.inbox-row', { hasText: 'Elegir A o B' }).click();
  await page.getByLabel('Tu respuesta a Ana').fill('La A');
  await page.waitForTimeout(SETTLED_MS);
  const send = page.getByRole('button', { name: 'Responder y cerrar' });
  await send.click();
  await page.getByRole('heading', { name: 'Beto te pide: Otra cosa' }).waitFor();
  await send.click();
  await page.getByText('No se tomó el clic').waitFor();
  await page.waitForTimeout(SETTLED_MS);
  assert.deepEqual(openAsks(), ['Otra cosa']);
  assert.ok(!bodies(id).some((body) => body!.includes('Todavía no')));
});

test('en la cola, el nombre largo de una sala no tapa lo que pide', async (t) => {
  const { newRoom, rooms, open } = await openSalas(t);
  const { id, ids } = newRoom('Comparación de presupuestos para la cocina nueva y el lavadero de la casa vieja', ['Ana']);
  rooms.postMessage({ roomId: id, author: 'human', body: '@Ana hola', clientId: 'hola' });
  rooms.postMessage({ roomId: id, author: ids[0]!, body: 'Contexto.', ask: 'Elegir A o B' });
  const page = await open(id, { width: 900, height: 660 });
  await page.keyboard.press('Control+j');
  await page.locator('.turn-card').waitFor();
  const title = await page.getByRole('heading', { name: 'Ana te pide: Elegir A o B', includeHidden: true }).boundingBox();
  assert.ok(title!.width > 250, `El título quedó en ${title!.width} px.`);
});

test('Escape sale de la cola desde la respuesta, y lo escrito queda', async (t) => {
  const { ask, open, id } = await withAsk(t);
  ask(0, 'Elegir A o B');
  const page = await open(id);
  await page.keyboard.press('Control+j');
  const field = page.getByLabel('Tu respuesta a Ana');
  await field.fill('La A');
  await field.press('Escape');
  await field.waitFor({ state: 'detached' });
  await page.keyboard.press('Control+j');
  assert.equal(await field.inputValue(), 'La A');
});

test('al cerrar un pedido con Listo desde la charla, el foco pasa al campo', async (t) => {
  const { ask, open, id } = await withAsk(t);
  ask(0, 'Elegir A o B');
  const page = await open(id);
  await page.locator('.message').getByRole('button', { name: 'Listo' }).click();
  await eventually(async () => assert.ok(await isFocused(page, '#message')));
});

test('un mensaje que las tarjetas dejan fuera de la vista no se da por leído', async (t) => {
  const { edited, open, id, ids, rooms, moderator } = await withAsk(t);
  const repo = realpathSync.native(tempDir(t));
  const lines = (letter: string) => Array.from({ length: 9 }, (_, at) => `${letter}${at}\n`).join('');
  writeFileSync(join(repo, 'a.ts'), lines('a'));
  moderator.setRepo(id, repo);
  moderator.setEditor(id, ids[0]!);
  edited(id, ids[0]!, 'a.ts', [lines('a'), lines('b')]);
  const page = await open(id, { width: 1700, height: 420 });
  await page.locator('.turn-card .diff').waitFor();
  const { event } = rooms.postMessage({ roomId: id, author: ids[0]!, body: 'Algo nuevo' });
  const message = page.locator('.message', { hasText: 'Algo nuevo' });
  await message.waitFor({ state: 'attached' });
  const read = () => page.evaluate(`Number(localStorage.getItem('leido:${id}'))`) as Promise<number>;
  await page.waitForTimeout(SETTLED_MS);
  assert.ok((await read()) < event.seq);
  await page.evaluate(`document.querySelector('#chat-messages').scrollBy(0, -60)`);
  await page.waitForTimeout(SETTLED_MS);
  assert.ok((await read()) < event.seq);
  await message.scrollIntoViewIfNeeded();
  await eventually(async () => assert.equal(await read(), event.seq));
});

test('con la cola abierta, la charla que queda tapada no se da por leída', async (t) => {
  const { open, id, ids, rooms } = await withAsk(t);
  const page = await open(id);
  const row = page.locator('#room-list .room', { hasText: 'Pruebas' });
  await row.waitFor();
  await page.keyboard.press('Control+j');
  await page.getByRole('heading', { name: 'Te toca', exact: true }).waitFor();
  rooms.postMessage({ roomId: id, author: ids[0]!, body: 'Algo nuevo' });
  await row.getByText('Nuevo').waitFor();
  await page.keyboard.press('Escape');
  await row.getByText('Nuevo').waitFor({ state: 'detached' });
});

async function withHiddenAsk(t: Parameters<typeof openSalas>[0]) {
  const salas = await withAsk(t);
  const { event } = salas.ask(0, 'Elegir A o B');
  salas.rooms.postMessage({ roomId: salas.id, author: salas.ids[1]!, body: 'Un renglón.\n\n'.repeat(60) });
  const page = await salas.open(salas.id, NARROW);
  return { ...salas, event, page, bar: page.locator('button.your-turn') };
}

test('la línea «Te toca a vos» aparece solo si el pedido no se ve, y lleva a la cola', async (t) => {
  const { page, bar } = await withHiddenAsk(t);
  await bar.click();
  await page.getByRole('heading', { name: 'Ana te pide: Elegir A o B' }).waitFor();
  await page.getByRole('button', { name: 'Ver el mensaje' }).click();
  await page.getByRole('button', { name: 'Responder a Ana' }).waitFor();
  await bar.waitFor({ state: 'detached' });
});

test('el foco pasa al campo cuando el pedido se cierra solo', async (t) => {
  const { page, bar, rooms, id, event } = await withHiddenAsk(t);
  await bar.focus();
  rooms.closeAsks(id, [event.seq]);
  await eventually(async () => assert.ok(await isFocused(page, '#message')));
});
