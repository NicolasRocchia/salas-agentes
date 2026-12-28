import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { tempDir } from '../test/helpers.ts';
import { closeBrowser, eventually, openSalas } from './setup.ts';

after(closeBrowser);

// Lo que un clic tiene que esperar después de que la lista cambia, con margen.
const SETTLED_MS = 700;

test('el agente convocado piensa, contesta y su respuesta aparece en la charla', async (t) => {
  const { newRoom, open, adapter } = await openSalas(t);
  const { id } = newRoom('Pruebas', ['Ana']);
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  adapter.scripts.push(async (turn) => {
    // Si el test falla antes de soltarlo, cerrar la app corta el turno: sin esto, el proceso no termina.
    await Promise.race([asked, turn.aborted()]);
    if (!turn.signal.aborted) await turn.say('Acá estoy.');
  });
  const page = await open(id);
  await page.locator('#message').fill('@Ana hola');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Cortar turno' }).waitFor();
  answer();
  await page.locator('article', { hasText: 'Acá estoy.' }).waitFor();
  await page.getByRole('button', { name: 'Cortar turno' }).waitFor({ state: 'detached' });
});

test('Cortar turno corta al agente', async (t) => {
  const { newRoom, open, adapter } = await openSalas(t);
  const { id } = newRoom('Pruebas', ['Ana']);
  adapter.scripts.push(async (turn) => turn.aborted());
  const page = await open(id);
  await page.locator('#message').fill('@Ana hola');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Cortar turno' }).click();
  await page.getByRole('button', { name: 'Cortar turno' }).waitFor({ state: 'detached' });
  assert.ok(adapter.turns[0]!.signal.aborted);
});

test('Ir a lo nuevo aparece al volver a una sala con novedades que no entran', async (t) => {
  const { newRoom, open, rooms } = await openSalas(t);
  const a = newRoom('Sala A', ['Ana']);
  newRoom('Sala B', ['Beto']);
  rooms.postMessage({ roomId: a.id, author: 'human', body: '@Ana hola', clientId: 'hola' });
  const page = await open(a.id);
  await page.getByRole('button', { name: /^Sala B/ }).click();
  await page.getByRole('heading', { name: 'Sala B' }).waitFor();
  rooms.postMessage({ roomId: a.id, author: a.ids[0]!, body: `Novedad\n\n${'Un renglón.\n\n'.repeat(60)}` });
  await page.getByRole('button', { name: /^Sala A/ }).click();
  await page.getByRole('button', { name: '↑ Ir a lo nuevo' }).click();
  await eventually(async () => {
    const line = (await page.locator('.new-line').boundingBox())!;
    const chat = (await page.locator('#chat-messages').boundingBox())!;
    assert.ok(line.y >= chat.y && line.y < chat.y + chat.height);
  });
  await page.getByRole('button', { name: '↑ Ir a lo nuevo' }).waitFor({ state: 'detached' });
});

test('un clic apurado en Correr no aprueba el comando que reemplazó al anterior', async (t) => {
  const { newRoom, open, rooms, moderator, adapter } = await openSalas(t);
  const { id, ids } = newRoom('Pruebas', ['Ana']);
  const repo = realpathSync.native(tempDir(t));
  execFileSync('git', ['init', '-q', join(repo, 'repo')]);
  moderator.setRepo(id, join(repo, 'repo'));
  moderator.setEditor(id, ids[0]!);
  const inTurn = async (command: string) => {
    adapter.scripts.push(async (turn) => {
      await turn.call('repo_run', { command, reason: 'ver si anda' });
      await turn.say('Pedido.');
    });
    rooms.postMessage({ roomId: id, author: 'human', body: '@Ana dale', clientId: command });
    await eventually(() => assert.equal(rooms.find(id).run?.command, command));
  };
  await inTurn('git status');
  const page = await open(id);
  const run = page.getByRole('button', { name: 'Correr', exact: true });
  await run.waitFor();
  await page.waitForTimeout(SETTLED_MS);
  await inTurn('git log');
  await page.locator('.run-requested', { hasText: 'git log' }).waitFor();
  await run.click();
  await page.getByText('No se tomó el clic').waitFor();
  assert.equal(rooms.find(id).run!.state, 'pending');
  await page.waitForTimeout(SETTLED_MS);
  await run.click();
  await eventually(() => assert.notEqual(rooms.find(id).run!.state, 'pending'));
});
