import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeBrowser, eventually, isFocused, NARROW, openSalas } from './setup.ts';

after(closeBrowser);

// Lo que un clic tiene que esperar después de que la lista cambia, con margen.
const SETTLED_MS = 700;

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

test('Listo cierra el pedido, y un clic apurado no se lo lleva', async (t) => {
  const { ask, open, id, openAsks } = await withAsk(t);
  ask(0, 'Elegir A o B');
  const page = await open(id);
  const done = page.getByRole('button', { name: 'Listo, el pedido de Ana' });
  await done.waitFor();
  await page.waitForTimeout(SETTLED_MS);
  ask(1, 'Otra cosa');
  await page.getByRole('button', { name: 'Listo, el pedido de Beto' }).waitFor();
  await done.click();
  await page.getByText('No se tomó el clic').waitFor();
  assert.deepEqual(openAsks().sort(), ['Elegir A o B', 'Otra cosa']);
  await page.waitForTimeout(SETTLED_MS);
  await done.click();
  await eventually(() => assert.deepEqual(openAsks(), ['Otra cosa']));
});

test('con la ventana angosta, Responder cierra el panel y deja el foco en el campo', async (t) => {
  const { ask, open, id } = await withAsk(t);
  ask(0, 'Elegir A o B');
  const page = await open(id, NARROW);
  await page.locator('button.your-turn').click();
  await page.getByRole('button', { name: 'Responder a Ana' }).click();
  await eventually(async () => {
    assert.ok(await isFocused(page, '#message'));
    assert.equal(await page.locator('.side-backdrop').count(), 0);
  });
});

test('el foco pasa al campo cuando el pedido se cierra solo', async (t) => {
  const { ask, open, id, rooms } = await withAsk(t);
  const { event } = ask(0, 'Elegir A o B');
  const page = await open(id, NARROW);
  await page.locator('button.your-turn').focus();
  rooms.closeAsks(id, [event.seq]);
  await eventually(async () => assert.ok(await isFocused(page, '#message')));
});
