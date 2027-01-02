import assert from 'node:assert/strict';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test, type TestContext } from 'node:test';
import type { PendingChanges } from '../src/shared/types.ts';
import { tempDir } from '../test/helpers.ts';
import { closeBrowser, eventually, isFocused, openSalas, SETTLED_MS, SMALL, WIDE } from './setup.ts';

after(closeBrowser);

const files = Array.from({ length: 40 }, (_, at) => ({
  path: `src/archivo-${at}.ts`, kind: 'modified', before: 'a\n', after: 'b\n', authors: ['Ana'], reason: 'Prueba', sensitive: false, conflict: null, committed: null,
}));
const changes: PendingChanges = { token: 't', head: 'h', files: files as PendingChanges['files'] };

function newRoomWithEdits(t: TestContext, { moderator, newRoom, edited }: Awaited<ReturnType<typeof openSalas>>, name: string, paths: string[]): string {
  const { id, ids } = newRoom(name, [`Ana-${name}`]);
  const repo = realpathSync.native(tempDir(t));
  moderator.setRepo(id, repo);
  moderator.setEditor(id, ids[0]!);
  for (const path of paths) {
    writeFileSync(join(repo, path), 'a\n');
    edited(id, ids[0]!, path, ['a\n', 'b\n']);
  }
  return id;
}

test('con la revisión abierta, Ctrl+F busca un archivo y lo deja a la vista; con el foco en la charla, busca en los mensajes', async (t) => {
  const { moderator, newRoom, open } = await openSalas(t);
  const { id, ids } = newRoom('Pruebas', ['Ana']);
  moderator.setRepo(id, tempDir(t));
  moderator.setEditor(id, ids[0]!);
  const page = await open(id, WIDE, async (page) => void (await page.route('**/changes', (route) => route.fulfill({ json: changes }))));
  await page.getByRole('button', { name: 'Cambios' }).click();
  await page.getByRole('button', { name: 'Revisar y aplicar' }).click();
  await eventually(async () => assert.ok(await isFocused(page, '#review-title')));
  await page.locator('.file-search').waitFor();

  await page.keyboard.press('Control+f');
  assert.ok(await isFocused(page, '.file-search input'));
  await page.keyboard.type('archivo-3');
  const inView = (path: string) =>
    page.evaluate(`(() => {
      const list = document.querySelector('.review-index').getBoundingClientRect();
      const row = document.querySelector('.review-row[aria-current][title="${path}"]')?.getBoundingClientRect();
      const file = document.querySelector('.review-file[aria-label="${path}"]');
      return file !== null && row !== undefined && row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
    })()`);
  await eventually(async () => assert.ok(await inView('src/archivo-3.ts')));
  for (let pressed = 0; pressed < 10; pressed++) await page.keyboard.press('Enter');
  await page.locator('.search-count', { hasText: '11 de 11' }).waitFor();
  await eventually(async () => assert.ok(await inView('src/archivo-39.ts')));

  await page.locator('#message').focus();
  await page.keyboard.press('Control+f');
  await eventually(async () => assert.ok(await isFocused(page, '.room-search input')));
});

test('al revisar los cambios de otra sala no quedan los archivos de la anterior', async (t) => {
  const salas = await openSalas(t);
  const [first] = ['Una', 'Otra'].map((name) => newRoomWithEdits(t, salas, name, [`${name}-0.ts`, `${name}-1.ts`]));
  const page = await salas.open(first!);
  const reviewFromInbox = async (name: string) => {
    await page.keyboard.press('Control+j');
    const row = page.locator('.inbox-row', { hasText: name });
    const card = page.locator('.turn-card', { hasText: name });
    await row.or(card).first().waitFor();
    if (await row.count()) await row.click();
    await card.getByRole('button', { name: 'Revisar', exact: true }).click();
  };
  await reviewFromInbox('Una');
  await page.locator('.review-file[aria-label="Una-0.ts"]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.review-file').waitFor({ state: 'hidden' });
  await reviewFromInbox('Otra');
  await page.locator('.review-file[aria-label="Otra-0.ts"]').waitFor();
  assert.equal(await page.locator('.review-row[title^="Una-"]').count(), 0);
});

test('en la ventana más chica se ve cada archivo desde arriba, y los botones del commit al abrirlo', async (t) => {
  const salas = await openSalas(t);
  const page = await salas.open(newRoomWithEdits(t, salas, 'Chica', ['uno.ts', 'dos.ts', 'tres.ts']), SMALL);
  const isInView = (selector: string) =>
    page.evaluate(`(() => {
      const target = document.querySelector('${selector}');
      if (!target) return false;
      const { left, top, width, height } = target.getBoundingClientRect();
      return target.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    })()`);
  const seesChangeOf = (path: string) => eventually(async () => assert.ok(await isInView(`.review-file[aria-label="${path}"] .added`)));

  await page.locator('.turn-card').getByRole('button', { name: 'Revisar', exact: true }).click();
  await seesChangeOf('dos.ts');
  await page.waitForTimeout(SETTLED_MS);
  await page.getByRole('button', { name: 'Aplicar y commitear…' }).click();
  await eventually(async () => assert.ok((await isInView('#commit-message')) && (await isInView('.review-foot .primary'))));
  await page.getByRole('button', { name: 'Siguiente: tres.ts' }).click();
  await seesChangeOf('tres.ts');
});
