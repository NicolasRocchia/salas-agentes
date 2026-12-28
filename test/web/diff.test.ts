import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { diffLines } from '../../src/shared/diff.ts';
import { following, mount, outline, web } from './mount.ts';

const { Diff, NumberedDiff } = await web<typeof import('../../src/web/Diff.tsx')>('Diff.tsx');

const es = { label: 'Diferencia', same: 'No hay líneas distintas.', unfinished: (line: string) => `${line} ⟨sin salto de línea al final⟩` };
const en: typeof es = { label: 'Difference', same: 'No lines differ.', unfinished: (line) => `${line} ⟨no newline at end of file⟩` };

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

test('la línea que quedó sin salto de línea al final lo dice en el idioma de la pantalla, numerada o no', async (t) => {
  const speak = following(t);
  const pairs = [['uno\ndos\n', 'uno\ndos'], ['uno\ndos', 'uno\ntres\n']] as const;
  const shown = pairs.flatMap(([before, after], index) => [
    createElement(Diff, { key: `suelta ${index}`, before, after }),
    createElement(NumberedDiff, { key: `numerada ${index}`, lines: diffLines(before, after) }),
  ]);
  const { container } = await mount(t, createElement('div', null, shown));
  const numbered = (kind: string, sign: string, text: string, number = '') => [
    `    div.${kind}`,
    `      span.line-number[aria-hidden="true"]${number && ` "${number}"`}`,
    `      span.line-sign "${sign}"`,
    `      span "${text}"`,
  ];
  await said(speak, () => outline(container.firstElementChild!), (P) => [
    'div',
    `  div.diff[role="region"][tabindex="0"][aria-label="${P.label}"]`,
    '    div.same "  uno"',
    '    div.removed "− dos"',
    `    div.added "+ ${P.unfinished('dos')}"`,
    '  div.diff.numbered',
    ...numbered('same', ' ', 'uno', '1'),
    ...numbered('removed', '−', 'dos'),
    ...numbered('added', '+', P.unfinished('dos'), '2'),
    `  div.diff[role="region"][tabindex="0"][aria-label="${P.label}"]`,
    '    div.same "  uno"',
    `    div.removed "− ${P.unfinished('dos')}"`,
    '    div.added "+ tres"',
    '  div.diff.numbered',
    ...numbered('same', ' ', 'uno', '1'),
    ...numbered('removed', '−', P.unfinished('dos')),
    ...numbered('added', '+', 'tres', '2'),
  ]);
});

test('la línea marcada conserva sus espacios y tabuladores finales', async (t) => {
  const [before, after] = ['x \t', 'x \t\n'];
  const plain = createElement(Diff, { before, after });
  const numbered = createElement(NumberedDiff, { lines: diffLines(before, after) });
  const { container } = await mount(t, createElement('div', null, plain, numbered));
  assert.equal(container.querySelector('.diff:not(.numbered) .removed')!.textContent, `− ${es.unfinished('x \t')}`);
  assert.equal(container.querySelector('.diff.numbered .removed span:last-child')!.textContent, es.unfinished('x \t'));
});
