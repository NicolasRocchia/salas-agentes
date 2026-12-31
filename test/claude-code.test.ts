import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ClaudeCodeAdapter, findClaude, parseLogin } from '../src/server/adapters/claude-code.ts';
import { setLanguage } from '../src/shared/texts/index.ts';
import { commandOf, onEnd, runAdapter, tempDir, unusable } from './helpers.ts';

const fake = new ClaudeCodeAdapter(() => ({
  command: process.execPath,
  prefix: [join(import.meta.dirname, 'fake-claude.mjs')],
}));

const missing = new ClaudeCodeAdapter(() => null);

test('informa la sesión y el resultado, y el comando no lleva el token', async () => {
  const { events, result } = await runAdapter(fake, { prompt: 'línea 1\nlínea "2" áé', sessionId: 'abc', model: 'sonnet' });
  assert.deepEqual(result, { ok: true, finalText: 'línea 1\nlínea "2" áé', exitCode: 0, usage: { sessionCostUsd: 0.5 } });
  assert.ok(events.some((event) => event.type === 'session' && event.sessionId === 'abc'));
  assert.match(commandOf(events), /--model sonnet --resume abc/);
  assert.doesNotMatch(commandOf(events), /secreto/);
});

test('el texto con que cierra el turno llega sin el token', async () => {
  assert.equal((await runAdapter(fake, { prompt: 'mi clave es salas_secreto' })).result.finalText, 'mi clave es •••');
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

test('si el programa no existe, termina con un error, en el idioma de la instalación', async (t) => {
  assert.equal((await runAdapter(missing)).result.error, 'No encontré Claude Code. Instalalo y comprobá que "claude" funcione en una terminal.');
  setLanguage('en');
  onEnd(t, () => setLanguage('es'));
  assert.equal((await runAdapter(missing)).result.error, 'Claude Code was not found. Install it and check that "claude" works in a terminal.');
});

test('abortar corta el proceso, antes o durante el turno', async () => {
  assert.equal((await runAdapter(fake, {}, AbortSignal.abort())).result.ok, false);
  const start = Date.now();
  const { result } = await runAdapter(fake, { prompt: 'cuelga' }, AbortSignal.timeout(500));
  assert.equal(result.ok, false);
  assert.ok(Date.now() - start < 3000);
});

test('detecta la versión instalada y dice por qué no sirve otra', async (t) => {
  assert.deepEqual(await fake.detect(), { ok: true, version: '2.1.348' });
  process.env.FAKE_VERSION = '2.1.200 (Claude Code)';
  onEnd(t, () => delete process.env.FAKE_VERSION);
  const path = process.execPath;
  assert.deepEqual(unusable(await fake.detect()), {
    reason: 'outdated',
    status: 409,
    message: `Hace falta Claude Code 2.1.259 o posterior y encontré la 2.1.200 en ${path}. Corré "claude update" o, si lo instalaste con WinGet, "winget upgrade Anthropic.ClaudeCode".`,
    code: 'claude_code_outdated',
    values: { minimum: '2.1.259', version: '2.1.200', path },
  });
  process.env.FAKE_VERSION = 'no es una versión';
  assert.deepEqual(unusable(await fake.detect()), {
    reason: 'broken',
    status: 409,
    message: `Encontré Claude Code en ${path}, pero no entendí su versión: "no es una versión".`,
    code: 'program_version_unreadable',
    values: { program: 'Claude Code', path, output: 'no es una versión' },
  });
  process.env.FAKE_VERSION = `  {x} $& "comillas" ${'ñ'.repeat(70)}`;
  const shown = `{x} $& "comillas" ${'ñ'.repeat(42)}`;
  assert.equal(shown.length, 60);
  assert.deepEqual(unusable(await fake.detect()), {
    reason: 'broken',
    status: 409,
    message: `Encontré Claude Code en ${path}, pero no entendí su versión: "${shown}".`,
    code: 'program_version_unreadable',
    values: { program: 'Claude Code', path, output: shown },
  });
  process.env.FAKE_VERSION = `${'ñ'.repeat(59)}🐝 y sigue`;
  assert.deepEqual(unusable(await fake.detect()), {
    reason: 'broken',
    status: 409,
    message: `Encontré Claude Code en ${path}, pero no entendí su versión: "${'ñ'.repeat(59)}".`,
    code: 'program_version_unreadable',
    values: { program: 'Claude Code', path, output: 'ñ'.repeat(59) },
  });
  assert.deepEqual(unusable(await missing.detect()), {
    reason: 'missing',
    status: 409,
    message: 'No encontré Claude Code. Instalalo y comprobá que "claude" funcione en una terminal.',
    code: 'program_not_found',
    values: { program: 'Claude Code', command: 'claude' },
  });
  assert.deepEqual(unusable(await broken.detect()), {
    reason: 'broken',
    status: 409,
    message: `Encontré Claude Code en ${GONE}, pero no respondió a --version.`,
    code: 'program_no_version',
    values: { program: 'Claude Code', path: GONE },
  });
});

const GONE = join(import.meta.dirname, 'no-existe.exe');
const broken = new ClaudeCodeAdapter(() => ({ command: GONE, prefix: [] }));

test('distingue un programa que falta de una carpeta de trabajo que falta', async () => {
  assert.match((await runAdapter(missing)).result.error!, /No encontré Claude Code/);
  assert.match((await runAdapter(broken)).result.error!, /No existe el programa/);
  const workdir = join(import.meta.dirname, 'no-existe');
  assert.match((await runAdapter(fake, { workdir })).result.error!, /Falta la carpeta de trabajo/);
});

test('lee solo si hay sesión, y ante la duda no afirma nada', () => {
  assert.equal(parseLogin('{"loggedIn":true,"email":"a@b.c"}'), true);
  assert.equal(parseLogin('{"loggedIn":false}'), false);
  for (const output of ['', 'unknown command', 'null', '{}', '{"loggedIn":"no"}']) assert.equal(parseLogin(output), null, output);
});

test('encuentra Claude Code instalado con npm, que en su carpeta solo deja un .cmd', (t) => {
  const dir = tempDir(t);
  const file = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const executable = join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', file);
  mkdirSync(dirname(executable), { recursive: true });
  writeFileSync(executable, '');
  const before = process.env.PATH;
  onEnd(t, () => (process.env.PATH = before));
  process.env.PATH = dir;
  assert.equal(findClaude()?.command, executable);
});
