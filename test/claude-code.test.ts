import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AdapterEvent, TurnRequest } from '../src/server/adapters/adapter.ts';
import { ClaudeCodeAdapter } from '../src/server/adapters/claude-code.ts';
import { onEnd } from './helpers.ts';

const fake = new ClaudeCodeAdapter(process.execPath, [join(import.meta.dirname, 'fake-claude.mjs')]);

async function run(request: Partial<TurnRequest>, signal = new AbortController().signal, adapter = fake) {
  const events: AdapterEvent[] = [];
  const full: TurnRequest = {
    sessionId: null,
    system: 'sistema',
    prompt: 'hola',
    model: null,
    workdir: import.meta.dirname,
    mcpUrl: 'http://127.0.0.1:1/mcp',
    token: 'salas_secreto',
    ...request,
  };
  for await (const event of adapter.run(full, signal)) events.push(event);
  const last = events.at(-1)!;
  assert.ok(last.type === 'result');
  return { events, result: last.result };
}

const commandOf = (events: AdapterEvent[]) => {
  const launched = events.find((event) => event.type === 'launched');
  assert.ok(launched);
  return launched.command;
};

test('informa la sesión y el resultado, y el comando no lleva el token', async () => {
  const { events, result } = await run({ prompt: 'línea 1\nlínea "2" áé', sessionId: 'abc', model: 'sonnet' });
  assert.deepEqual(result, { ok: true, exitCode: 0, sessionCostUsd: 0.5 });
  assert.ok(events.some((event) => event.type === 'session' && event.sessionId === 'abc'));
  assert.match(commandOf(events), /--model sonnet --resume abc/);
  assert.doesNotMatch(commandOf(events), /secreto/);
});

test('reconoce la sesión perdida y la falta de inicio de sesión', async () => {
  assert.equal((await run({ prompt: 'perdida' })).result.sessionLost, true);
  assert.match((await run({ prompt: 'sin login' })).result.error!, /usá \/login/);
});

test('si el proceso se cae, informa el motivo sin el token', async () => {
  const { result } = await run({ prompt: 'explota' });
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 3);
  assert.match(result.error!, /falló con •••/);
});

test('si el programa no existe, termina con un error', async () => {
  const { result } = await run({}, undefined, new ClaudeCodeAdapter('no-existe-este-programa'));
  assert.match(result.error!, /No pude iniciar/);
});

test('abortar corta el proceso, antes o durante el turno', async () => {
  assert.equal((await run({}, AbortSignal.abort())).result.ok, false);
  const start = Date.now();
  const { result } = await run({ prompt: 'cuelga' }, AbortSignal.timeout(500));
  assert.equal(result.ok, false);
  assert.ok(Date.now() - start < 3000);
});

test('detecta la versión instalada y rechaza una vieja', async (t) => {
  assert.deepEqual(await fake.detect(), { ok: true, version: '2.1.348' });
  process.env.FAKE_VERSION = '2.1.200 (Claude Code)';
  onEnd(t, () => delete process.env.FAKE_VERSION);
  const old = await fake.detect();
  assert.ok(!old.ok && /claude update/.test(old.problem));
  const missing = await new ClaudeCodeAdapter('no-existe-este-programa').detect();
  assert.ok(!missing.ok && /No encontré/.test(missing.problem));
});
