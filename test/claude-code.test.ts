import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { ClaudeCodeAdapter } from '../src/server/adapters/claude-code.ts';
import { commandOf, onEnd, runAdapter } from './helpers.ts';

const fake = new ClaudeCodeAdapter({
  command: process.execPath,
  prefix: [join(import.meta.dirname, 'fake-claude.mjs')],
});

const missing = new ClaudeCodeAdapter({ command: 'no-existe-este-programa', prefix: [] });

test('informa la sesión y el resultado, y el comando no lleva el token', async () => {
  const { events, result } = await runAdapter(fake, { prompt: 'línea 1\nlínea "2" áé', sessionId: 'abc', model: 'sonnet' });
  assert.deepEqual(result, { ok: true, exitCode: 0, usage: { sessionCostUsd: 0.5 } });
  assert.ok(events.some((event) => event.type === 'session' && event.sessionId === 'abc'));
  assert.match(commandOf(events), /--model sonnet --resume abc/);
  assert.doesNotMatch(commandOf(events), /secreto/);
});

test('reconoce la sesión perdida y la falta de inicio de sesión', async () => {
  assert.equal((await runAdapter(fake, { prompt: 'perdida' })).result.sessionLost, true);
  assert.match((await runAdapter(fake, { prompt: 'sin login' })).result.error!, /usá \/login/);
});

test('si el proceso se cae, informa el motivo sin el token', async () => {
  const { result } = await runAdapter(fake, { prompt: 'explota' });
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 3);
  assert.match(result.error!, /falló con •••/);
});

test('si el programa no existe, termina con un error', async () => {
  const { result } = await runAdapter(missing);
  assert.match(result.error!, /No pude iniciar/);
});

test('abortar corta el proceso, antes o durante el turno', async () => {
  assert.equal((await runAdapter(fake, {}, AbortSignal.abort())).result.ok, false);
  const start = Date.now();
  const { result } = await runAdapter(fake, { prompt: 'cuelga' }, AbortSignal.timeout(500));
  assert.equal(result.ok, false);
  assert.ok(Date.now() - start < 3000);
});

test('detecta la versión instalada y rechaza una vieja', async (t) => {
  assert.deepEqual(await fake.detect(), { ok: true, version: '2.1.348' });
  process.env.FAKE_VERSION = '2.1.200 (Claude Code)';
  onEnd(t, () => delete process.env.FAKE_VERSION);
  const old = await fake.detect();
  assert.ok(!old.ok && /claude update/.test(old.problem));
  const absent = await missing.detect();
  assert.ok(!absent.ok && /No encontré/.test(absent.problem));
});
