import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement } from 'react';
import type { Language } from '../../src/shared/texts/index.ts';
import type { Kept } from '../../src/web/useProblem.ts';
import { mount, shared, web } from './mount.ts';

const { useProblem } = await web<typeof import('../../src/web/useProblem.ts')>('useProblem.ts');
const { Refusal } = await web<typeof import('../../src/web/api.ts')>('api.ts');
const { setLanguage } = await shared<typeof import('../../src/shared/texts/index.ts')>('texts/index.ts');

async function noticeOf(t: TestContext, kept: Kept) {
  t.after(() => act(() => setLanguage('es')));
  let keep!: (problem: Kept) => void;
  function Notice() {
    const [problem, setProblem] = useProblem();
    keep = setProblem;
    return createElement('p', null, problem);
  }
  const { container } = await mount(t, createElement(Notice));
  await act(() => keep(kept));
  return { said: () => container.textContent, speak: (language: Language) => act(() => setLanguage(language)) };
}

test('un aviso que ya está a la vista cambia con el idioma, sin volver a guardarlo', async (t) => {
  const { said, speak } = await noticeOf(t, { say: ({ composer }) => composer.sendFailed });
  assert.equal(said(), 'No se pudo enviar. Probá de nuevo.');
  await speak('en');
  assert.equal(said(), "The message couldn't be sent. Try again.");
  await speak('es');
  assert.equal(said(), 'No se pudo enviar. Probá de nuevo.');
});

test('el rechazo de un pedido que ya está a la vista también cambia con el idioma', async (t) => {
  const message = 'La imagen mide 8001×2: el máximo es 8000 píxeles por lado.';
  const refused = new Refusal(413, { message, code: 'image_side_too_long', values: { width: 8001, height: 2, count: 8000 } });
  const { said, speak } = await noticeOf(t, { error: refused });
  assert.equal(said(), message);
  await speak('en');
  assert.equal(said(), 'The image is 8001×2: the maximum is 8000 pixels per side.');
  await speak('es');
  assert.equal(said(), message);
});
