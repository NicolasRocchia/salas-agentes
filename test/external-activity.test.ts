import assert from 'node:assert/strict';
import test from 'node:test';
import { ExternalActivity } from '../src/server/external-activity.ts';

test('dos waits, finalización doble y marca de última llamada', () => {
  let tick = 0;
  const activity = new ExternalActivity(() => {}, () => String(++tick));
  assert.deepEqual(activity.snapshot('r', 'a'), { waiting: false, lastContactAt: null });
  const end1 = activity.beginWait('r', 'a');
  const end2 = activity.beginWait('r', 'a');
  end1(); end1();
  assert.deepEqual(activity.snapshot('r', 'a'), { waiting: true, lastContactAt: '3' });
  end2(); end2();
  assert.deepEqual(activity.snapshot('r', 'a'), { waiting: false, lastContactAt: '4' });
});

test('salida, reingreso y finalizador atrasado quedan separados', () => {
  let tick = 0;
  const activity = new ExternalActivity(() => {}, () => String(++tick));
  const staleEnd = activity.beginWait('r', 'a');
  activity.forget('r', 'a');
  const currentEnd = activity.beginWait('r', 'a');
  staleEnd();
  assert.deepEqual(activity.snapshot('r', 'a'), { waiting: true, lastContactAt: '2' });
  currentEnd();
  assert.equal(activity.snapshot('r', 'a').waiting, false);
});

test('salas, agentes, lecturas y reinicios no se confunden', () => {
  const activity = new ExternalActivity(() => {});
  const end = activity.beginWait('r', 'a');
  activity.touch('r', 'b');
  assert.equal(activity.snapshot('s', 'a').waiting, false);
  assert.equal(activity.snapshot('r', 'b').waiting, false);
  assert.equal(new ExternalActivity(() => {}).snapshot('r', 'a').lastContactAt, null);
  end();
});

test('beginWait notifica una sola vez y cerrar dos veces no duplica avisos', () => {
  let notices = 0;
  const activity = new ExternalActivity(() => { notices++; });
  const end = activity.beginWait('r', 'a');
  assert.equal(notices, 1);
  end(); end();
  assert.equal(notices, 2);
});
