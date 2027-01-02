import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { PendingChanges } from '../src/shared/types.ts';
import { tempDir } from '../test/helpers.ts';
import { closeBrowser, eventually, isFocused, openSalas, WIDE } from './setup.ts';

after(closeBrowser);

const files = Array.from({ length: 40 }, (_, at) => ({
  path: `src/archivo-${at}.ts`, kind: 'modified', before: 'a\n', after: 'b\n', authors: ['Ana'], reason: 'Prueba', sensitive: false, conflict: null, committed: null,
}));
const changes: PendingChanges = { token: 't', head: 'h', files: files as PendingChanges['files'] };

test('con la revisión abierta, Ctrl+F busca un archivo y lo deja a la vista; con el foco en la charla, busca en los mensajes', async (t) => {
  const { moderator, newRoom, open } = await openSalas(t);
  const { id, ids } = newRoom('Pruebas', ['Ana']);
  moderator.setRepo(id, tempDir(t));
  moderator.setEditor(id, ids[0]!);
  const page = await open(id, WIDE, async (page) => void (await page.route('**/changes', (route) => route.fulfill({ json: changes }))));
  await page.getByRole('tab', { name: 'Cambios' }).click();
  await page.getByRole('button', { name: 'Revisar y aplicar' }).click();
  await eventually(async () => assert.ok(await isFocused(page, '#review-title')));
  await page.locator('.file-search').waitFor();

  await page.keyboard.press('Control+f');
  assert.ok(await isFocused(page, '.file-search input'));
  await page.keyboard.type('archivo-3');
  const inView = (path: string) =>
    page.evaluate(`(() => {
      const shown = document.querySelector('.review-files').getBoundingClientRect();
      const found = document.querySelector('.review-file.found[aria-label="${path}"] .review-file-head')?.getBoundingClientRect();
      return found !== undefined && found.top >= shown.top - 1 && found.bottom <= shown.bottom + 1;
    })()`);
  await eventually(async () => assert.ok(await inView('src/archivo-3.ts')));
  for (let pressed = 0; pressed < 10; pressed++) await page.keyboard.press('Enter');
  await page.locator('.search-count', { hasText: '11 de 11' }).waitFor();
  await eventually(async () => assert.ok(await inView('src/archivo-39.ts')));

  await page.locator('#message').focus();
  await page.keyboard.press('Control+f');
  await eventually(async () => assert.ok(await isFocused(page, '.room-search input')));
});
