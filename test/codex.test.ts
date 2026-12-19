import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { CodexAdapter, parseModels } from '../src/server/adapters/codex.ts';
import { commandOf, onEnd, runAdapter } from './helpers.ts';

const fake = new CodexAdapter(() => ({
  command: process.execPath,
  prefix: [join(import.meta.dirname, 'fake-codex.mjs')],
}));

test('informa la sesión y el uso, y el comando no lleva el token', async () => {
  const { events, result } = await runAdapter(fake, { prompt: 'hola', model: 'gpt-6-astra' });
  assert.deepEqual(result, {
    ok: true,
    finalText: 'hola',
    exitCode: 0,
    usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 },
  });
  assert.ok(events.some((event) => event.type === 'session' && event.sessionId === 'abc'));
  assert.doesNotMatch(commandOf(events), /secreto| resume /);
});

test('lo que escribe antes de usar una tool no cuenta como cierre del turno', async () => {
  assert.equal((await runAdapter(fake, { prompt: 'calla' })).result.finalText, '');
});

test('mantiene el aislamiento también al retomar una sesión', async () => {
  for (const sessionId of [null, 'abc']) {
    const { events } = await runAdapter(fake, { sessionId });
    const command = commandOf(events);
    for (const part of [
      '--ignore-user-config',
      '--ignore-rules',
      'sandbox_mode="read-only"',
      'approval_policy="never"',
      'web_search="disabled"',
      'agents.enabled=false',
      'skills.include_instructions=false',
      'skills.bundled.enabled=false',
      'features.shell_tool=false',
      'features.unified_exec=false',
    ]) {
      assert.ok(command.includes(part), part);
    }
    assert.doesNotMatch(command, /bypass/);
    assert.equal(/ resume .* abc -$/s.test(command), sessionId !== null);
  }
});

test('informa los fallos sin el token y reconoce la sesión perdida', async () => {
  const failed = (await runAdapter(fake, { prompt: 'falla' })).result;
  assert.equal(failed.error, 'Codex devolvió un error: modelo no disponible •••');
  assert.ok(!failed.sessionLost);
  assert.equal((await runAdapter(fake, { prompt: 'perdida' })).result.sessionLost, true);
});

test('abortar corta el proceso', async () => {
  const start = Date.now();
  const { result } = await runAdapter(fake, { prompt: 'cuelga' }, AbortSignal.timeout(500));
  assert.equal(result.ok, false);
  assert.ok(Date.now() - start < 3000);
});

test('detecta la versión instalada, una vieja y la falta del programa', async (t) => {
  assert.deepEqual(await fake.detect(), { ok: true, version: '0.153.4' });
  process.env.FAKE_VERSION = 'codex-cli 0.130.0';
  onEnd(t, () => delete process.env.FAKE_VERSION);
  const old = await fake.detect();
  assert.ok(!old.ok && old.reason === 'outdated' && /la 0\.130\.0 en .+codex update/.test(old.problem));
  process.env.FAKE_VERSION = 'no es una versión';
  const unreadable = await fake.detect();
  assert.ok(!unreadable.ok && unreadable.reason === 'broken' && /no entendí su versión/.test(unreadable.problem));
  const silent = await new CodexAdapter(() => ({ command: join(import.meta.dirname, 'no-existe.exe'), prefix: [] })).detect();
  assert.ok(!silent.ok && silent.reason === 'broken' && /no respondió/.test(silent.problem));
  const missing = new CodexAdapter(() => null);
  const absent = await missing.detect();
  assert.ok(!absent.ok && absent.reason === 'missing');
  assert.match((await runAdapter(missing)).result.error!, /No encontré Codex/);
});

test('toma los modelos visibles del catálogo y descarta lo que no entiende', () => {
  const entry = (slug: string, visibility = 'list') => ({ slug, display_name: slug.toUpperCase(), visibility });
  const models = [entry('gpt-a'), entry('interno', 'hide'), entry('--config')];
  assert.deepEqual(parseModels(JSON.stringify({ models })), { 'gpt-a': 'GPT-A' });
  for (const output of ['', 'texto', '{}', '[]', 'null', '{"models":{}}']) assert.equal(parseModels(output), null, output);
});
