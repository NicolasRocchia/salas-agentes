import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeText, replaceSection, validateDocument } from '../src/server/sections.ts';
import { diffLines } from '../src/shared/diff.ts';
import { offsetOf, parseSections, titleAt } from '../src/shared/sections.ts';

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

test('rechaza documentos con secciones repetidas, bloques sin cerrar, que no son texto o demasiado largos', () => {
  const refused = (content: string, code: string, message: string, values?: object) =>
    assert.throws(() => validateDocument(content), { statusCode: 400, code, message, values });
  refused('## índice\n## Indice\n', 'document_section_repeated', 'Hay dos secciones llamadas "Indice".', { title: 'Indice' });
  refused('## Uno\n```\nsin cerrar', 'document_fence_open', 'Hay un bloque de código sin cerrar.');
  refused('a\0b', 'document_not_text', 'El documento no es texto.');
  refused('a'.repeat(100_001), 'document_too_long', 'El documento pasa el máximo de 100.000 caracteres.', { max: '100.000' });
  assert.equal(validateDocument('a'.repeat(100_000)).length, 1);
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
    assert.throws(() => replaceSection('', title, 'a'), { statusCode: 400, code: 'section_title_invalid', values: { count: 120 } }, JSON.stringify(title));
  }
  const refused = [
    ['a\n## Otra\nb', 'section_content_many'],
    ['## Otra\nb', 'section_content_many'],
    ['  \n', 'section_content_many'],
    ['## Uno\n', 'section_would_be_empty'],
  ] as const;
  for (const [body, code] of refused) assert.throws(() => replaceSection('', 'Uno', body), { statusCode: 400, code }, JSON.stringify(body));
  assert.throws(() => replaceSection('', 'Uno', '```\nabierto'), { statusCode: 400, code: 'document_fence_open', message: 'Hay un bloque de código sin cerrar.' });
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
