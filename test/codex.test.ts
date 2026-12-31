import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { CodexAdapter, parseModels } from '../src/server/adapters/codex.ts';
import { setLanguage } from '../src/shared/texts/index.ts';
import { commandOf, exitCodeOf, onEnd, runAdapter, unusable } from './helpers.ts';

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
    assert.doesNotMatch(command, /bypass| -m /);
    assert.equal(/ resume .* abc -$/s.test(command), sessionId !== null);
  }
});

test('el modelo elegido llega al comando, también al retomar una sesión', async () => {
  const command = async (sessionId: string | null) => commandOf((await runAdapter(fake, { model: 'gpt-6-astra', sessionId })).events);
  assert.match(await command(null), / -m gpt-6-astra -$/);
  assert.match(await command('abc'), / resume .* -m gpt-6-astra abc -$/s);
});

test('informa los fallos sin el token y reconoce la sesión perdida', async () => {
  const failed = (await runAdapter(fake, { prompt: 'falla' })).result;
  assert.equal(failed.error, 'Codex devolvió un error: modelo no disponible •••');
  assert.ok(!failed.sessionLost);
  assert.equal((await runAdapter(fake, { prompt: 'perdida' })).result.sessionLost, true);
});

test('que falte iniciar sesión se reconoce por lo que dijo el programa, no por el código con que terminó', async () => {
  const loggedOut = (await runAdapter(fake, { prompt: 'sin login' })).result;
  assert.equal(loggedOut.error, 'Codex no tiene la sesión iniciada: abrí una terminal y corré "codex login".');
  const died = (await runAdapter(fake, { prompt: 'muere' })).result;
  const exitCode = exitCodeOf(401);
  assert.deepEqual(died, { ok: false, error: `Codex devolvió un error: código de salida ${exitCode}`, sessionLost: false, exitCode });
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
  const path = process.execPath;
  assert.deepEqual(unusable(await fake.detect()), {
    reason: 'outdated',
    status: 409,
    message: `Hace falta Codex CLI 0.153.4 o posterior y encontré la 0.130.0 en ${path}. Corré "codex update".`,
    code: 'codex_outdated',
    values: { minimum: '0.153.4', version: '0.130.0', path },
  });
  process.env.FAKE_VERSION = 'no es una versión';
  assert.deepEqual(unusable(await fake.detect()), {
    reason: 'broken',
    status: 409,
    message: `Encontré Codex CLI en ${path}, pero no entendí su versión: "no es una versión".`,
    code: 'program_version_unreadable',
    values: { program: 'Codex CLI', path, output: 'no es una versión' },
  });
  process.env.FAKE_VERSION = `  {x} $& "comillas" ${'ñ'.repeat(70)}`;
  const shown = `{x} $& "comillas" ${'ñ'.repeat(42)}`;
  assert.equal(shown.length, 60);
  assert.deepEqual(unusable(await fake.detect()), {
    reason: 'broken',
    status: 409,
    message: `Encontré Codex CLI en ${path}, pero no entendí su versión: "${shown}".`,
    code: 'program_version_unreadable',
    values: { program: 'Codex CLI', path, output: shown },
  });
  process.env.FAKE_VERSION = `${'ñ'.repeat(59)}🐝 y sigue`;
  assert.deepEqual(unusable(await fake.detect()), {
    reason: 'broken',
    status: 409,
    message: `Encontré Codex CLI en ${path}, pero no entendí su versión: "${'ñ'.repeat(59)}".`,
    code: 'program_version_unreadable',
    values: { program: 'Codex CLI', path, output: 'ñ'.repeat(59) },
  });
  const gone = join(import.meta.dirname, 'no-existe.exe');
  assert.deepEqual(unusable(await new CodexAdapter(() => ({ command: gone, prefix: [] })).detect()), {
    reason: 'broken',
    status: 409,
    message: `Encontré Codex CLI en ${gone}, pero no respondió a --version.`,
    code: 'program_no_version',
    values: { program: 'Codex CLI', path: gone },
  });
  const missing = new CodexAdapter(() => null);
  const notFound = 'No encontré Codex CLI. Instalalo y comprobá que "codex" funcione en una terminal.';
  assert.deepEqual(unusable(await missing.detect()), {
    reason: 'missing',
    status: 409,
    message: notFound,
    code: 'program_not_found',
    values: { program: 'Codex CLI', command: 'codex' },
  });
  assert.equal((await runAdapter(missing)).result.error, notFound);
  setLanguage('en');
  onEnd(t, () => setLanguage('es'));
  assert.equal((await runAdapter(missing)).result.error, 'Codex CLI was not found. Install it and check that "codex" works in a terminal.');
});

test('toma los modelos visibles del catálogo y descarta lo que no entiende', () => {
  const entry = (slug: string, visibility = 'list') => ({ slug, display_name: slug.toUpperCase(), visibility });
  const models = [entry('gpt-a'), entry('interno', 'hide'), entry('--config'), entry('x'.repeat(80)), entry('y'.repeat(81))];
  assert.deepEqual(parseModels(JSON.stringify({ models })), { 'gpt-a': 'GPT-A', ['x'.repeat(80)]: 'X'.repeat(80) });
  const useless = [entry('interno', 'hide'), entry('--config'), entry('y'.repeat(81))];
  assert.equal(parseModels(JSON.stringify({ models: useless })), null, 'un catálogo del que nada vale no reemplaza la lista fija');
  for (const output of ['', 'texto', '{}', '[]', 'null', '{"models":{}}']) assert.equal(parseModels(output), null, output);
});
