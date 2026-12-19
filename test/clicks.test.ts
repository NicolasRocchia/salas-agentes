import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSecondClick } from '../src/web/clicks.ts';

test('solo el segundo clic de un doble clic se descarta', () => {
  assert.deepEqual([0, 1, 2, 3].map((detail) => isSecondClick({ detail })), [false, false, true, true], '0 es el teclado');
});
