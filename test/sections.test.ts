import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeText, replaceSection, validateDocument } from '../src/server/sections.ts';
import { diffLines } from '../src/shared/diff.ts';
import { linkDefinitions, offsetOf, parseSections, titleAt } from '../src/shared/sections.ts';

const titles = (content: string) => parseSections(content).sections.map(({ title }) => title);

test('separa por ## y respeta los bloques de código y los subtítulos', () => {
  const content = '# Plan\n\n## Uno\na\n### Sub\n```md\n## No\n```\n~~~~\n~~~\n## Tampoco\n~~~~\n## Dos ##\nb\n## C#\nc';
  assert.deepEqual(titles(content), [null, 'Uno', 'Dos', 'C#']);
  assert.equal(parseSections(content).sections.map(({ text }) => text).join(''), content);
  assert.deepEqual(titles(normalizeText('\uFEFF## Uno\r\na\r\n## Dos\r\n')), ['Uno', 'Dos']);
  assert.deepEqual(titles(''), []);
});

test('ubica una sección en el texto y dice en cuál está una posición', () => {
  const content = '# Plan\n\n## Uno\na\n\n## Dos\nb';
  const at = content.indexOf('## Dos');
  assert.deepEqual([offsetOf(content, 'dos'), offsetOf(content, null), offsetOf(content, 'No está')], [at, 0, 0]);
  assert.deepEqual([0, at - 1, at, content.length].map((offset) => titleAt(content, offset)), [null, 'Uno', 'Dos', 'Dos']);
  assert.equal(titleAt('', 0), null);
  const spaced = '\n\n## Uno\na\n## Dos\nb';
  assert.equal(offsetOf(spaced, 'Dos'), spaced.indexOf('## Dos'), 'cuentan los renglones en blanco del comienzo');
  assert.deepEqual([0, spaced.indexOf('a'), spaced.indexOf('b')].map((offset) => titleAt(spaced, offset)), ['Uno', 'Uno', 'Dos']);
});

test('junta los enlaces definidos en todo el documento, y nada que se vería', () => {
  const links = ['[guia]: https://example.com/manual', '  [Otra guía]: <https://example.com/b> "Título"', "[c]: http://example.com 'C'  "];
  const text = [
    '[nota]: esto es un texto', '[ ]: https://example.com', '[^1]: https://example.com', '- [x]: https://example.com', '    [d]: https://example.com',
    '[e]: https://example.com y algo más', '[f]: https://example.com/a(b', '[g]: <https://example.com', '[h]: otra.md', 'Ver [i]: https://example.com',
  ];
  assert.equal(linkDefinitions(`## Uno\n${[...text, ...links].join('\n')}\n\n## Dos\nb`), links.join('\n'));
  assert.equal(linkDefinitions('## Uno\na'), '');
});

test('rechaza documentos con secciones repetidas, bloques sin cerrar o demasiado largos', () => {
  assert.throws(() => validateDocument('## Índice\n## indice\n'), /dos secciones/);
  assert.throws(() => validateDocument('## Uno\n```\nsin cerrar'), /sin cerrar/);
  assert.throws(() => validateDocument('a'.repeat(100_001)), /máximo/);
});

test('reemplaza una sección sin tocar las demás, o la crea al final', () => {
  const content = '# Plan\n\n## Uno\n\na\n\n## Dos\n\nb\n';
  assert.equal(replaceSection(content, 'uno', 'nuevo'), '# Plan\n\n## Uno\n\nnuevo\n\n## Dos\n\nb\n');
  assert.equal(replaceSection(content, '## Dos', '## Dos\n\nnuevo'), '# Plan\n\n## Uno\n\na\n\n## Dos\n\nnuevo\n');
  assert.equal(replaceSection(content, 'Tres', 'c'), `${content}\n## Tres\n\nc\n`);
  assert.equal(replaceSection('', 'Uno', 'a'), '## Uno\n\na\n');
  assert.equal(replaceSection(content, 'Dos', 'b'), content);
});

test('rechaza títulos y contenidos que alterarían otras secciones', () => {
  for (const title of ['A\n## B', '   ', 'A ##', 'x'.repeat(121)]) {
    assert.throws(() => replaceSection('', title, 'a'), /título/, JSON.stringify(title));
  }
  for (const body of ['a\n## Otra\nb', '## Otra\nb', '```\nabierto', '  \n', '## Uno\n']) {
    assert.throws(() => replaceSection('', 'Uno', body), /sección|sin cerrar/, JSON.stringify(body));
  }
  assert.equal(replaceSection('', 'Uno', '```\n## ejemplo\n```'), '## Uno\n\n```\n## ejemplo\n```\n');
});

test('la diferencia muestra solo lo que cambió, con contexto', () => {
  const before = Array.from({ length: 20 }, (_, index) => `l${index}`).join('\n');
  const lines = diffLines(before, before.replace('l10', 'nuevo'));
  assert.deepEqual(lines.map(({ kind, text }) => `${kind}:${text}`), [
    'gap:⋯', 'same:l8', 'same:l9', 'removed:l10', 'added:nuevo', 'same:l11', 'same:l12', 'gap:⋯',
  ]);
  assert.deepEqual(lines.map(({ number }) => number), [null, 9, 10, null, 11, 12, 13, null], 'los números son los del archivo nuevo');
  assert.deepEqual(diffLines('', 'a\n'), [{ kind: 'added', text: 'a', number: 1 }]);
  assert.ok(diffLines('a\nb', 'a\nb').every(({ kind }) => kind === 'gap'));
});
