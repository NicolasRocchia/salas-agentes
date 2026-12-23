import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { freePort } from './helpers.ts';

const REPEATS = 20;

test('freePort no reparte dos veces un puerto en el mismo proceso, por más que el azar lo repita', async (t) => {
  const first = await freePort();
  const random = crypto.randomInt;
  const pick = t.mock.method(crypto, 'randomInt', ((min: number, max: number) => (pick.mock.callCount() < REPEATS ? first : random(min, max))) as typeof random);
  syncBuiltinESMExports();
  try {
    assert.notEqual(await freePort(), first);
    assert.ok(pick.mock.callCount() > REPEATS, 'el puerto repetido se ofreció y se descartó cada vez');
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
