import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Worker } from 'node:worker_threads';
import { RequestError } from '../src/server/errors.ts';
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
  assert.throws(() => agents.renewToken('nico'), { statusCode: 404, code: 'external_agent_missing', values: { name: 'nico' } });
});

test('rechaza nombres no válidos, repetidos o que imitan a otros', (t) => {
  const { agents } = setUp(t);
  agents.create('José');
  for (const name of ['', 'Ana María', 'a@b', 'x'.repeat(33)]) {
    assert.throws(() => agents.create(name), /sin espacios/);
  }
  for (const name of ['jose', 'JOSÉ', 'José'.normalize('NFD'), 'nico', 'SISTEMA']) {
    assert.throws(() => agents.create(name), { statusCode: 409, code: 'agent_name_taken' });
  }
});

test('los rechazos de nombres llevan su código y nombran al participante como está guardado, o como se lo pidió si no existe', (t) => {
  const { agents } = setUp(t);
  const refused = (act: () => unknown) => {
    try {
      act();
    } catch (error) {
      return error instanceof RequestError ? [error.statusCode, error.problem] : error;
    }
    return null;
  };
  agents.create('José');
  const codex = agents.ensureManaged('Ñandú', 'codex', null);
  const invalid = [400, { message: 'El nombre lleva hasta 32 letras, números o guiones, sin espacios.', code: 'name_invalid', values: { count: 32 } }];
  assert.deepEqual(refused(() => agents.create('Ana María')), invalid);
  assert.deepEqual(refused(() => agents.ensureManaged('con espacio', 'codex', null)), invalid);
  assert.deepEqual(refused(() => agents.renameHuman('')), invalid);
  assert.deepEqual(refused(() => agents.ensureManaged(' jose ', 'codex', null)), [
    409,
    { message: '"José" ya existe y es de otro tipo. Elegí otro nombre.', code: 'agent_name_other_kind', values: { name: 'José' } },
  ]);
  assert.deepEqual(refused(() => agents.ensureManaged('ÑANDU'.normalize('NFD'), 'claude-code', 'opus')), [
    409,
    { message: '"Ñandú" ya existe y es de otro tipo. Elegí otro nombre.', code: 'agent_name_other_kind', values: { name: 'Ñandú' } },
  ]);
  assert.equal(agents.ensureManaged('ñandu', 'codex', 'gpt-6-astra'), codex, 'con el mismo programa es el mismo agente');
  assert.deepEqual(refused(() => agents.renameHuman('JOSE')), [
    409,
    { message: 'Ya hay un participante llamado "José". Elegí otro nombre.', code: 'name_taken', values: { name: 'José' } },
  ]);
  assert.deepEqual(refused(() => agents.renewToken(' BeTo ')), [
    404,
    { message: 'No hay un agente externo llamado " BeTo ".', code: 'external_agent_missing', values: { name: ' BeTo ' } },
  ]);
  assert.deepEqual(refused(() => agents.create(' ñandú '.normalize('NFD'))), [
    409,
    { message: 'Ya existe "Ñandú". Elegí otro nombre, por ejemplo "ñandú-2".', code: 'agent_name_taken', values: { name: 'Ñandú', free: 'ñandú-2' } },
  ]);
});

test('la persona elige su nombre, sin repetir el de un agente ni el del sistema', (t) => {
  const { agents } = setUp(t);
  agents.create('Claude');
  assert.deepEqual(agents.renameHuman(' Ana '), { before: 'Nico', after: 'Ana' });
  assert.equal(agents.nameOf('human'), 'Ana');
  assert.equal(agents.renameHuman('Ana'), null, 'el mismo nombre no cambia nada');
  for (const name of ['claude', 'Sistema']) assert.throws(() => agents.renameHuman(name), /Ya hay un participante/);
  assert.throws(() => agents.renameHuman('Ana María'), /sin espacios/);
  assert.throws(() => agents.create('ana'), { statusCode: 409, code: 'agent_name_taken', values: { name: 'Ana', free: 'ana-2' } }, 'un agente nuevo tampoco puede llamarse como la persona');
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
