import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitText, sizeOf } from '../src/server/response.ts';

test('un texto que entra en el tope se devuelve entero, aunque termine en un emoji', () => {
  assert.equal(fitText('🐝', 10), '🐝');
  assert.equal(fitText('🐝', 10, 'end'), '🐝');
  assert.equal(fitText('abc🐝', sizeOf('abc🐝')), 'abc🐝');
});

test('lo que entra de un texto en un tope de bytes se toma del comienzo o del final, sin partir un carácter visible', () => {
  assert.equal(fitText('abcdef', 100), 'abcdef');
  assert.equal(fitText('abcdef', 100, 'end'), 'abcdef');
  assert.equal(fitText('a'.repeat(50), 26), 'a'.repeat(20));
  assert.equal(fitText(`${'a'.repeat(50)}z`, 26, 'end'), `${'a'.repeat(19)}z`);
  assert.equal(fitText(`${'a'.repeat(18)}🇦🇷${'b'.repeat(10)}`, 29), 'a'.repeat(18));
  assert.equal(fitText(`${'a'.repeat(19)}e\u0301${'b'.repeat(10)}`, 26), 'a'.repeat(19));
  assert.equal(fitText(`${'b'.repeat(10)}🇦🇷${'a'.repeat(18)}`, 29, 'end'), 'a'.repeat(18));
  assert.equal(fitText(`${'b'.repeat(10)}e\u0301${'a'.repeat(19)}`, 27, 'end'), 'a'.repeat(19));
  assert.equal(fitText('abc', 0), '');
  assert.equal(fitText('abc', -5, 'end'), '');
});

test('con cualquier tope, lo que queda entra en el tope y está hecho de caracteres visibles enteros', () => {
  const visible = ['a', '"', 'ñ', '\n', '🐝', 'e\u0301', '🇦🇷', '\\', '👩‍👩‍👧', 'z'];
  const text = visible.join('');
  const starts = visible.map((_, count) => visible.slice(0, count).join('')).concat(text);
  const ends = visible.map((_, count) => visible.slice(visible.length - count).join('')).concat(text);
  for (let limit = 0; limit <= sizeOf(text); limit++) {
    const [start, end] = [fitText(text, limit), fitText(text, limit, 'end')];
    assert.ok(starts.includes(start) && ends.includes(end), `con ${limit}: ${JSON.stringify([start, end])}`);
    assert.ok([start, end].every((kept) => kept === '' || sizeOf(kept) <= limit), `con ${limit}: ${sizeOf(start)} y ${sizeOf(end)}`);
  }
  assert.deepEqual([fitText(text, sizeOf(text)), fitText(text, sizeOf(text), 'end')], [text, text]);
});
