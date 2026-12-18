import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeStep, isWaiting, SLOW_MS, stepOf, withChanges, type Attempt } from '../src/web/invitation.ts';

const START = Date.parse('2026-12-18T12:00:00.000Z');
const expiresAt = new Date(START + 600_000).toISOString();
const attempt = (fields: Partial<Attempt> = {}): Attempt => ({
  clientId: 'a',
  how: 'copied',
  ticket: { code: 'c', expiresAt },
  status: null,
  problem: null,
  startedAt: START,
  copy: 'done',
  ...fields,
});
const joined = (present: boolean): Attempt['status'] => ({
  state: 'joined',
  expiresAt,
  agent: { id: '1', name: 'Ana', present, waiting: false, lastContactAt: null },
});

test('una invitación pasa de prepararse a esperar, y avisa si tarda', () => {
  assert.equal(stepOf(attempt({ ticket: null }), START), 'creating');
  assert.equal(stepOf(attempt(), START + SLOW_MS), 'waiting');
  assert.equal(stepOf(attempt(), START + SLOW_MS + 1), 'slow');
  assert.equal(stepOf(attempt({ status: { state: 'pending', expiresAt } }), START + 1), 'waiting');
  assert.ok(isWaiting('slow') && isWaiting('waiting') && !isWaiting('joined'));
});

test('vence por el servidor o por el reloj, y no espera más', () => {
  assert.equal(stepOf(attempt({ status: { state: 'expired', expiresAt } }), START), 'expired');
  assert.equal(stepOf(attempt(), START + 600_000), 'expired');
  assert.equal(stepOf(attempt({ problem: 'gone' }), START), 'gone');
  assert.equal(stepOf(attempt({ ticket: null, problem: 'full' }), START), 'full');
});

test('con la consulta cortada, el intento sigue en espera', () => {
  assert.equal(stepOf(attempt({ problem: 'offline' }), START + 1), 'waiting');
});

test('entró se distingue de entró y ya salió, aunque después falle la consulta', () => {
  assert.equal(stepOf(attempt({ status: joined(true) }), START + 700_000), 'joined');
  assert.equal(stepOf(attempt({ status: joined(false) }), START), 'left');
  assert.equal(stepOf(attempt({ status: joined(true), problem: 'gone' }), START), 'joined');
});

test('una respuesta atrasada no deshace un ingreso ya confirmado', () => {
  const confirmed = attempt({ status: joined(true) });
  assert.equal(stepOf(withChanges(confirmed, { status: { state: 'pending', expiresAt } }), START), 'joined');
  assert.equal(stepOf(withChanges(confirmed, { status: { state: 'expired', expiresAt } }), START), 'joined');
  assert.equal(stepOf(withChanges(confirmed, { status: joined(false) }), START), 'left');
  assert.equal(stepOf(withChanges(attempt(), { status: joined(true) }), START), 'joined');
});

test('cada camino dice lo suyo mientras espera', () => {
  assert.match(describeStep(attempt(), 'waiting'), /Invitación copiada/);
  assert.match(describeStep(attempt({ copy: 'failed' }), 'waiting'), /No se pudo copiar/);
  assert.match(describeStep(attempt({ copy: 'again' }), 'waiting'), /Copiada otra vez/);
  assert.match(describeStep(attempt({ copy: 'pending' }), 'waiting'), /todavía no se copió/);
  assert.match(describeStep(attempt({ how: 'opened' }), 'waiting'), /Abriendo la ventana/);
  assert.match(describeStep(attempt({ how: 'opened' }), 'slow'), /confirmar la carpeta/);
  assert.equal(describeStep(attempt({ status: joined(true) }), 'joined'), '✓ Entró Ana.');
  assert.equal(describeStep(attempt({ status: joined(false) }), 'left'), 'Ana entró, pero ya no está en la sala.');
});
