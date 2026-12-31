import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ClaudeCodeAdapter } from '../src/server/adapters/claude-code.ts';
import { describeStartProblem, type Program } from '../src/server/adapters/cli-process.ts';
import { CodexAdapter } from '../src/server/adapters/codex.ts';
import { setLanguage } from '../src/shared/texts/index.ts';
import { exitCodeOf, onEnd, startApp, tempDir, until } from './helpers.ts';

type Name = 'Ana' | 'Beto';

const playing = (script: string) => (scene: string): Program => ({ command: process.execPath, prefix: [join(import.meta.dirname, script), `--escena=${scene}`] });
const claude = playing('fake-claude.mjs');
const codex = playing('fake-codex.mjs');

async function failuresTold(t: TestContext): Promise<string[]> {
  const programs: Record<Name, Program | null> = { Ana: claude('hola'), Beto: codex('hola') };
  const adapters = [new ClaudeCodeAdapter(() => programs.Ana), new CodexAdapter(() => programs.Beto)];
  const { rooms, agents, db, dir } = await startApp(t, [], adapters);
  const room = rooms.create('Pruebas');
  db.prepare('UPDATE rooms SET rules = ? WHERE id = ?').run(JSON.stringify({ ...room.rules, responders: 'mentioned' }), room.id);
  rooms.join(room.id, agents.ensureManaged('Ana', 'claude-code', 'haiku'));
  rooms.join(room.id, agents.ensureManaged('Beto', 'codex', 'haiku'));
  const workdir = rooms.workdir(room.id);
  const gone: Program = { command: join(dir, 'no-existe.exe'), prefix: [] };
  const ended = () => rooms.eventsSince(room.id, 0).filter(({ type }) => type === 'turn_end').length;
  const fails = async (name: Name, program: Program | null) => {
    const before = ended();
    programs[name] = program;
    rooms.postMessage({ roomId: room.id, author: 'human', body: `@${name} seguí`, clientId: crypto.randomUUID() });
    await until(() => ended() === before + 1);
  };

  rmSync(workdir, { recursive: true });
  await fails('Ana', claude('hola'));
  await fails('Beto', codex('hola'));
  mkdirSync(workdir);
  await fails('Ana', gone);
  await fails('Ana', claude('explota'));
  await fails('Ana', claude('muere'));
  await fails('Ana', claude('sin login'));
  await fails('Ana', claude('perdida'));
  await fails('Ana', claude('raro'));
  await fails('Ana', claude('lista'));
  await fails('Ana', null);
  await fails('Beto', gone);
  await fails('Beto', codex('falla'));
  await fails('Beto', codex('perdida'));
  await fails('Beto', codex('muere'));
  await fails('Beto', codex('sin login'));
  await fails('Beto', codex('lista'));
  await fails('Beto', null);
  const failures = rooms.eventsSince(room.id, 0).filter(({ type }) => type === 'error');
  return failures.map(({ body }) => body!.replaceAll(workdir, 'C:\\Salas\\sala').replaceAll(gone.command, 'C:\\Salas\\no-existe.exe'));
}

test('cada explicación de por qué el programa de un agente no pudo responder queda entera en el registro', async (t) => {
  assert.deepEqual(await failuresTold(t), [
    'Ana no pudo responder. No pude iniciar Claude Code. Falta la carpeta de trabajo de la sala: C:\\Salas\\sala.',
    'Beto no pudo responder. No pude iniciar Codex. Falta la carpeta de trabajo de la sala: C:\\Salas\\sala.',
    'Ana no pudo responder. No pude iniciar Claude Code. No existe el programa C:\\Salas\\no-existe.exe.',
    'Ana no pudo responder. Claude Code terminó sin dar un resultado: falló con •••',
    'Ana no pudo responder. Claude Code terminó sin dar un resultado: código de salida 3',
    'Ana no pudo responder. Claude Code no tiene la sesión iniciada: abrí una terminal, corré "claude" y usá /login.',
    'Ana no pudo responder. Claude Code devolvió un error: No conversation found with session ID: x',
    'Ana no pudo responder. Claude Code devolvió un error: {said} y {program} "entre comillas"',
    'Ana no pudo responder. Claude Code devolvió un error: uno,dos',
    'Ana no pudo responder. No encontré Claude Code. Instalalo y comprobá que "claude" funcione en una terminal.',
    'Beto no pudo responder. No pude iniciar Codex. No existe el programa C:\\Salas\\no-existe.exe.',
    'Beto no pudo responder. Codex devolvió un error: modelo no disponible •••',
    'Beto no pudo responder. Codex devolvió un error: Error: thread/resume failed: no rollout found for thread id x',
    `Beto no pudo responder. Codex devolvió un error: código de salida ${exitCodeOf(401)}`,
    'Beto no pudo responder. Codex no tiene la sesión iniciada: abrí una terminal y corré "codex login".',
    'Beto no pudo responder. Codex devolvió un error: uno,dos',
    'Beto no pudo responder. No encontré Codex CLI. Instalalo y comprobá que "codex" funcione en una terminal.',
  ]);
});

test('con la instalación en inglés, cada explicación de por qué el programa de un agente no pudo responder queda escrita en inglés', async (t) => {
  setLanguage('en');
  onEnd(t, () => setLanguage('es'));
  assert.deepEqual(await failuresTold(t), [
    "Ana couldn't answer. Salas couldn't start Claude Code. The room's working folder is missing: C:\\Salas\\sala.",
    "Beto couldn't answer. Salas couldn't start Codex. The room's working folder is missing: C:\\Salas\\sala.",
    "Ana couldn't answer. Salas couldn't start Claude Code. The program C:\\Salas\\no-existe.exe doesn't exist.",
    "Ana couldn't answer. Claude Code ended without giving a result: falló con •••",
    "Ana couldn't answer. Claude Code ended without giving a result: exit code 3",
    'Ana couldn\'t answer. You aren\'t signed in to Claude Code: open a terminal, run "claude" and use /login.',
    "Ana couldn't answer. Claude Code returned an error: No conversation found with session ID: x",
    'Ana couldn\'t answer. Claude Code returned an error: {said} y {program} "entre comillas"',
    "Ana couldn't answer. Claude Code returned an error: uno,dos",
    'Ana couldn\'t answer. Claude Code was not found. Install it and check that "claude" works in a terminal.',
    "Beto couldn't answer. Salas couldn't start Codex. The program C:\\Salas\\no-existe.exe doesn't exist.",
    "Beto couldn't answer. Codex returned an error: modelo no disponible •••",
    "Beto couldn't answer. Codex returned an error: Error: thread/resume failed: no rollout found for thread id x",
    `Beto couldn't answer. Codex returned an error: exit code ${exitCodeOf(401)}`,
    'Beto couldn\'t answer. You aren\'t signed in to Codex: open a terminal and run "codex login".',
    "Beto couldn't answer. Codex returned an error: uno,dos",
    'Beto couldn\'t answer. Codex CLI was not found. Install it and check that "codex" works in a terminal.',
  ]);
});

const startProblems = (workdir: string) => {
  const command = 'C:\\Salas\\claude.exe';
  const denied = Object.assign(new Error('spawn EACCES'), { code: 'EACCES' });
  return [describeStartProblem(denied, command, workdir), describeStartProblem(new Error('sin más datos'), command, workdir)];
};

test('si el sistema no deja abrir el programa, la explicación lleva el código del error, o su mensaje si no trae código', (t) => {
  const workdir = tempDir(t);
  assert.deepEqual(startProblems(workdir), ['No se pudo abrir C:\\Salas\\claude.exe (EACCES).', 'No se pudo abrir C:\\Salas\\claude.exe (sin más datos).']);
  setLanguage('en');
  onEnd(t, () => setLanguage('es'));
  assert.deepEqual(startProblems(workdir), ["C:\\Salas\\claude.exe couldn't be opened (EACCES).", "C:\\Salas\\claude.exe couldn't be opened (sin más datos)."]);
});
