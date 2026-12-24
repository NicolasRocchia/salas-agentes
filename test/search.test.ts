import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage } from '../src/shared/texts/index.ts';
import { append, bySeq, closestFirst, describeResults, fold, foldQuery, matchesIn, nearest, step } from '../src/web/search.ts';

const found = (text: string, query: string) => matchesIn(fold(text).text, foldQuery(query)).length;

test('la búsqueda no distingue mayúsculas ni acentos, en ninguno de los dos lados', () => {
  assert.equal(found('La Configuración quedó lista', 'configuracion'), 1);
  assert.equal(found('La configuracion quedo lista', 'CONFIGURACIÓN'), 1);
  assert.equal(found('El año que viene', 'ano'), 1);
  assert.equal(found('La configuracio\u0301n', 'configuración'), 1);
});

test('un espacio escrito encuentra un salto de línea y los espacios de los bordes no cuentan', () => {
  assert.equal(found('primera\nsegunda', 'primera segunda'), 1);
  assert.equal(foldQuery('  hola   mundo '), 'hola mundo');
  assert.equal(foldQuery('   '), '');
});

test('varios espacios seguidos cuentan como uno, en el texto y en la búsqueda', () => {
  for (const query of ['npm  test', 'npm test', 'npm\n  test']) assert.equal(found('corré npm  test ahora', query), 1, query);
  const text = 'a \n\t b  c';
  const folded = fold(text);
  assert.equal(folded.text, 'a b c');
  assert.deepEqual([...folded.text].map((_, index) => text[folded.at![index]!]), ['a', ' ', 'b', ' ', 'c']);
  // Las sílabas coreanas se separan en más caracteres: el largo puede coincidir por casualidad.
  assert.ok(fold('한   x').at);
});

test('el espacio que queda entre dos partes del mismo párrafo cuenta una sola vez', () => {
  assert.deepEqual(append('npm ', ' test'), { text: 'npm test', start: 3 });
  assert.deepEqual(append('npm ', 'test'), { text: 'npm test', start: 4 });
  assert.deepEqual(append('npm', ' test'), { text: 'npm test', start: 3 });
  assert.deepEqual(append('npm ', ' '), { text: 'npm ', start: 3 });
  assert.deepEqual(append('uno\n', ' dos'), { text: 'uno\n dos', start: 4 });
});

test('una búsqueda vacía no encuentra nada', () => {
  assert.deepEqual(matchesIn('hola', ''), []);
});

test('se puede pedir solo una parte de las apariciones', () => {
  assert.deepEqual(matchesIn('aaaa', 'a', 2), [0, 1]);
  assert.deepEqual(matchesIn('aaaa', 'a', 1), [0]);
  assert.equal(matchesIn('a'.repeat(100_000), 'a').length, 100_000);
});

test('los símbolos se buscan tal cual', () => {
  assert.equal(found('a.b y axb', 'a.b'), 1);
  assert.equal(found('cuesta $5 (más IVA)', '(mas iva)'), 1);
});

test('la posición en el texto original se conserva con acentos sueltos y emojis', () => {
  const text = '👍 cafe\u0301 con leche';
  const folded = fold(text);
  const start = matchesIn(folded.text, 'con')[0]!;
  const from = folded.at ? folded.at[start]! : start;
  assert.equal(text.slice(from, from + 3), 'con');
});

test('empieza por el resultado más reciente y sin cambiar de mensaje si todavía coincide', () => {
  assert.equal(nearest([3, 8, 12], null), 12);
  assert.equal(nearest([3, 8, 12], 8), 8);
  assert.equal(nearest([3, 12], 8), 3);
  assert.equal(nearest([12], 8), 12);
  assert.equal(nearest([], 8), null);
});

test('se resalta primero lo más cercano al resultado que se está mirando', () => {
  assert.deepEqual(closestFirst([3, 8, 12, 20], 12), [12, 8, 20, 3]);
  assert.deepEqual(closestFirst([3, 8, 12], null), [12, 8, 3]);
  assert.deepEqual(closestFirst([], null), []);
});

test('avanza por seq y da la vuelta en las dos puntas', () => {
  assert.equal(step([3, 8, 12], 12, 'older'), 8);
  assert.equal(step([3, 8, 12], 3, 'older'), 12);
  assert.equal(step([3, 8, 12], 12, 'newer'), 3);
  assert.equal(step([3, 8, 12], 3, 'newer'), 8);
  assert.equal(step([], 3, 'older'), null);
});

test('cada mensaje se busca en su propio bloque, aunque antes haya avisos y propuestas marcados', () => {
  const [joined, proposal, first, second] = [4, 6, 7, 9].map((seq) => ({ dataset: { seq: `${seq}` } }));
  const shown = bySeq([joined!, proposal!, first!, second!]);
  assert.deepEqual([shown.get(7), shown.get(9), shown.get(8)], [first, second, undefined]);
});

test('un mensaje nuevo que coincide cambia el total y no el resultado que se está mirando', () => {
  assert.equal(describeResults([3, 8, 12], 8), '2 de 3');
  assert.equal(describeResults([3, 8, 12, 20], 8), '2 de 4');
  assert.equal(describeResults([], null), 'No aparece en esta sala.');
  assert.equal(describeResults([3, 8], null), '2 mensajes');
  assert.equal(describeResults([3], null), '1 mensaje');
});

test('el buscador cuenta los resultados en el idioma de la pantalla', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.deepEqual(
    [describeResults([3, 8, 12], 8), describeResults([], null), describeResults([3, 8], null), describeResults([3], 5)],
    ['2 of 3', 'No matches in this room.', '2 messages', '1 message'],
  );
});
