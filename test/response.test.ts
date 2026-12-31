import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitText, sizeOf } from '../src/server/response.ts';

test('un texto que entra en el tope se devuelve entero, aunque termine en un emoji', () => {
  assert.equal(fitText('🐝', 10), '🐝');
  assert.equal(fitText('🐝', 10, 'end'), '🐝');
  assert.equal(fitText('abc🐝', sizeOf('abc🐝')), 'abc🐝');
});
