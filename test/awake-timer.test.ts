import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { awakeTimer } from '../src/server/awake-timer.ts';
import { until } from './helpers.ts';

test('vence justo al cumplirse el plazo y una sola vez', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let expired = 0;
  awakeTimer(1000, () => (expired += 1));
  t.mock.timers.tick(999);
  assert.equal(expired, 0);
  t.mock.timers.tick(1);
  assert.equal(expired, 1);
  t.mock.timers.tick(5000);
  assert.equal(expired, 1);
});

test('volver a empezar descarta lo contado, y detenerlo lo apaga', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let expired = 0;
  const timer = awakeTimer(1000, () => (expired += 1));
  t.mock.timers.tick(900);
  timer.restart();
  t.mock.timers.tick(900);
  assert.equal(expired, 0);
  timer.stop();
  t.mock.timers.tick(5000);
  assert.equal(expired, 0);
});

function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  return (ms: number, lateMs = 0) => {
    now += ms + lateMs;
    t.mock.timers.tick(ms);
  };
}

test('un congelamiento en el último tramo no lo hace vencer al volver: da un tramo más', (t) => {
  const pass = clock(t);
  let expired = 0;
  awakeTimer(1000, () => (expired += 1));
  for (let slice = 0; slice < 9; slice += 1) pass(100);
  pass(100, 5000);
  assert.equal(expired, 0);
  pass(99);
  assert.equal(expired, 0);
  pass(1);
  assert.equal(expired, 1);
});

test('una suspensión suma un tramo, dure lo que dure', (t) => {
  const pass = clock(t);
  let expired = 0;
  awakeTimer(1000, () => (expired += 1));
  pass(100, 3_600_000);
  for (let slice = 0; slice < 8; slice += 1) pass(100);
  assert.equal(expired, 0);
  pass(100);
  assert.equal(expired, 1);
});

test('con la PC tan cargada que se atrasa en todos los tramos, vence igual', (t) => {
  const pass = clock(t);
  let expired = 0;
  awakeTimer(1000, () => (expired += 1));
  for (let slice = 0; slice < 9; slice += 1) pass(100, 1200);
  assert.equal(expired, 0);
  pass(100, 1200);
  assert.equal(expired, 1);
});

test('un congelamiento más largo que el plazo no lo agota', async () => {
  let expired = 0;
  awakeTimer(200, () => (expired += 1));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(expired, 0);
  await until(() => expired === 1);
});
