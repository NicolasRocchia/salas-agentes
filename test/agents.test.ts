import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Worker } from 'node:worker_threads';
import { onEnd, openRooms, tempDir } from './helpers.ts';

function setUp(t: TestContext) {
  const dir = tempDir(t);
  const opened = openRooms(dir);
  onEnd(t, () => opened.db.close());
  return { dir, ...opened };
}

test('el token identifica al agente y no se guarda', (t) => {
  const { db, agents } = setUp(t);
  const { token } = agents.create('Claude');
  const row = db.prepare(`SELECT * FROM agents WHERE name = 'Claude'`).get()!;
  assert.equal(agents.idByToken(token), row.id);
  assert.equal(agents.idByToken(`${token}x`), undefined);
  assert.ok(!JSON.stringify(row).includes(token));
});

test('un token nuevo conserva la identidad e invalida el anterior', (t) => {
  const { agents } = setUp(t);
  const first = agents.create('Claude');
  const id = agents.idByToken(first.token);
  const second = agents.renewToken('claude');
  assert.equal(agents.idByToken(second.token), id);
  assert.equal(agents.idByToken(first.token), undefined);
  assert.throws(() => agents.renewToken('Nico'), /No hay un agente externo/);
});

test('rechaza nombres no válidos, repetidos o que imitan a otros', (t) => {
  const { agents } = setUp(t);
  agents.create('José');
  for (const name of ['', 'Ana María', 'a@b', 'x'.repeat(33)]) {
    assert.throws(() => agents.create(name), /sin espacios/);
  }
  for (const name of ['jose', 'JOSÉ', 'José'.normalize('NFD'), 'nico', 'SISTEMA']) {
    assert.throws(() => agents.create(name), /Ya existe/);
  }
});

test('la persona elige su nombre, sin repetir el de un agente ni el del sistema', (t) => {
  const { agents } = setUp(t);
  agents.create('Claude');
  assert.deepEqual(agents.renameHuman(' Ana '), { before: 'Nico', after: 'Ana' });
  assert.equal(agents.nameOf('human'), 'Ana');
  assert.equal(agents.renameHuman('Ana'), null, 'el mismo nombre no cambia nada');
  for (const name of ['claude', 'Sistema']) assert.throws(() => agents.renameHuman(name), /Ya hay un participante/);
  assert.throws(() => agents.renameHuman('Ana María'), /sin espacios/);
  assert.throws(() => agents.create('ana'), /Ya existe/, 'un agente nuevo tampoco puede llamarse como la persona');
  assert.equal(agents.nameOf('human'), 'Ana');
});

test('el alta espera si otra conexión está escribiendo', async (t) => {
  const { dir, agents } = setUp(t);
  const worker = new Worker(
    `const { DatabaseSync } = require('node:sqlite');
     const { parentPort, workerData } = require('node:worker_threads');
     const db = new DatabaseSync(workerData);
     db.exec('BEGIN IMMEDIATE');
     parentPort.postMessage('bloqueada');
     Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
     db.exec('ROLLBACK');
     db.close();`,
    { eval: true, workerData: join(dir, 'salas.db') },
  );
  const finished = new Promise((resolve) => worker.once('exit', resolve));
  await new Promise((resolve) => worker.once('message', resolve));
  assert.ok(agents.create('Claude').token);
  await finished;
});
