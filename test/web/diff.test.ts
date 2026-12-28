import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { diffLines } from '../../src/shared/diff.ts';
import { following, mount, outline, web } from './mount.ts';

const { Diff, NumberedDiff } = await web<typeof import('../../src/web/Diff.tsx')>('Diff.tsx');

const es = { label: 'Diferencia', same: 'No hay líneas distintas.' };
const en: typeof es = { label: 'Difference', same: 'No lines differ.' };

async function said(speak: ReturnType<typeof following>, read: () => string[], expected: (P: typeof es) => string[]) {
  assert.deepEqual(read(), expected(es));
  await speak('en');
  assert.deepEqual(read(), expected(en));
  await speak('es');
  assert.deepEqual(read(), expected(es));
}

test('la diferencia entre dos textos dice su nombre en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const { container } = await mount(t, createElement(Diff, { before: 'uno\n', after: 'dos\n' }));
  await said(speak, () => outline(container.firstElementChild!), (P) => [
    `div.diff[role="region"][tabindex="0"][aria-label="${P.label}"]`,
    '  div.removed "− uno"',
    '  div.added "+ dos"',
  ]);
});

test('una diferencia sin cambios lo dice en el idioma de la pantalla, numerada o no', async (t) => {
  const speak = following(t);
  const same = createElement(Diff, { before: 'igual\n', after: 'igual\n' });
  const numbered = createElement(NumberedDiff, { lines: diffLines('igual\n', 'igual\n') });
  const { container } = await mount(t, createElement('div', null, same, numbered));
  await said(speak, () => outline(container.firstElementChild!), (P) => ['div', `  p.muted "${P.same}"`, `  p.muted "${P.same}"`]);
});
