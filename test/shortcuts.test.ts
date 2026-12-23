import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GO_TO_KEY, isKey, NEXT_WAITING_KEY, SEARCH_KEY, SIDES_KEY } from '../src/web/shortcuts.ts';

test('un atajo vale con su letra en minúscula o en mayúscula, como llegue del teclado', () => {
  const letters = [GO_TO_KEY, NEXT_WAITING_KEY, SIDES_KEY, SEARCH_KEY];
  assert.deepEqual(letters, ['K', 'J', 'B', 'F']);
  for (const letter of letters) {
    assert.deepEqual(
      [letter, letter.toLowerCase(), 'x', 'Enter'].map((key) => isKey({ key }, letter)),
      [true, true, false, false],
    );
  }
});
