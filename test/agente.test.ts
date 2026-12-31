import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { LanguageNotChosen } from '../src/server/installation.ts';
import { openRooms, tempDir } from './helpers.ts';

const ROOT = join(import.meta.dirname, '..');
const BOTH = { SALAS_IDIOMAS_OFRECIDOS: 'es,en' };
const OPERATIONS = [['Beto'], ['Ana', '--nuevo-token'], ['Caro', '--invitado', 'Pruebas']] as const;

// El comando guarda en la carpeta del proyecto: para no tocarla, corre desde una copia del código.
function codeApart(t: TestContext): string {
  const copy = tempDir(t);
  for (const part of ['src/server', 'src/shared']) cpSync(join(ROOT, part), join(copy, part), { recursive: true });
  return copy;
}

function command(copy: string, args: readonly string[], variables: Record<string, string> = {}) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(copy, 'src/server/agente.ts'), ...args], {
    // Sin los avisos del propio Node, que cambian con la versión: lo que queda en la salida de error lo dijo el comando.
    env: { ...process.env, NODE_NO_WARNINGS: '1', SALAS_IDIOMA: undefined, SALAS_IDIOMAS_OFRECIDOS: undefined, ...variables },
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { status, stdout, stderr };
}

function kept(copy: string) {
  const db = new DatabaseSync(join(copy, 'salas-data/salas.db'));
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(({ name }) => String(name));
    return Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT * FROM "${table}"`).all()]));
  } finally {
    db.close();
  }
}

function installed(copy: string) {
  const { settings, agents } = kept(copy);
  const withToken = agents?.filter(({ token_hash }) => token_hash !== null).map(({ name }) => name);
  return { language: settings?.map(({ value }) => value), agents: withToken?.sort() };
}

function withAnaInARoom(copy: string): void {
  const dataDir = join(copy, 'salas-data');
  mkdirSync(dataDir);
  const { db, agents, rooms } = openRooms(dataDir);
  rooms.create('Pruebas');
  agents.create('Ana');
  db.close();
}

test('con el idioma sin elegir, el comando no crea un agente, no renueva un token ni crea un invitado: dice cómo elegirlo y deja la base como estaba', (t) => {
  const copy = codeApart(t);
  withAnaInARoom(copy);
  const before = kept(copy);
  assert.deepEqual(installed(copy), { language: [], agents: ['Ana'] });

  for (const args of OPERATIONS) {
    assert.deepEqual(command(copy, args, BOTH), { status: 1, stdout: '', stderr: `${new LanguageNotChosen(['es', 'en']).message}\n` }, args.join(' '));
    assert.deepEqual(kept(copy), before, args.join(' '));
  }
});

test('la variable elige el idioma una sola vez: después vale el guardado, aunque pida otro', (t) => {
  const copy = codeApart(t);
  withAnaInARoom(copy);
  const tokenOfAna = () => kept(copy).agents?.find(({ name }) => name === 'Ana')?.token_hash;
  const first = tokenOfAna();
  const after = (args: readonly string[], SALAS_IDIOMA: string) => {
    const { status, stderr } = command(copy, args, { ...BOTH, SALAS_IDIOMA });
    assert.deepEqual([status, stderr], [0, ''], args.join(' '));
    return installed(copy);
  };

  const [create, renew, invite] = OPERATIONS;
  assert.deepEqual(after(create, 'en'), { language: ['en'], agents: ['Ana', 'Beto'] });
  assert.deepEqual(after(renew, 'es'), { language: ['en'], agents: ['Ana', 'Beto'] });
  assert.notEqual(tokenOfAna(), first);
  assert.deepEqual(after(invite, 'es'), { language: ['en'], agents: ['Ana', 'Beto', 'Caro'] });
});

test('con un solo idioma ofrecido el comando no pide nada: crea el agente y la instalación queda en ese idioma', (t) => {
  const copy = codeApart(t);
  const { status, stdout, stderr } = command(copy, ['Ana'], { SALAS_IDIOMAS_OFRECIDOS: 'es' });
  assert.deepEqual([status, stderr], [0, '']);
  assert.match(stdout, /^Agente creado: Ana\n\nConectalo desde la carpeta donde abrís Claude Code:\n\n  claude mcp add /);
  assert.deepEqual(installed(copy), { language: ['es'], agents: ['Ana'] });
});

test('lo que el comando escribe en la terminal sale en el idioma de la instalación, y sin una todavía, en español', (t) => {
  const copy = codeApart(t);
  const usage = () => command(copy, []).stderr.split('\n')[0];
  assert.equal(usage(), 'Uso:');

  const created = command(copy, ['Ana'], { ...BOTH, SALAS_IDIOMA: 'en' });
  assert.match(created.stdout, /^Agent created: Ana\n\nConnect it from the folder where you open Claude Code:\n\n  claude mcp add /);
  assert.equal(usage(), 'Usage:');
  assert.match(command(copy, ['Ana']).stderr, /^"Ana" already exists\./);
});
