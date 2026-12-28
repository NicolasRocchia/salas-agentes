import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test, type TestContext } from 'node:test';
import { parseSync } from 'vite';
import type { RequestError } from '../src/server/errors.ts';
import { setLanguage, type Language } from '../src/shared/texts/index.ts';
import { setUp, type Json } from './moderator-setup.ts';

const ROOT = join(import.meta.dirname, '..');
const named = (file: string) => relative(ROOT, file).replaceAll('\\', '/');

interface Loads {
  files: string[];
  byHand: boolean;
}

function loadsOf(file: string, source: string): Loads {
  const { program, errors } = parseSync(file, source);
  assert.deepEqual(errors, [], file);
  const loads: Loads = { files: [], byHand: false };
  const visit = (node: any): void => {
    if (!node || typeof node.type !== 'string') return;
    const declared = /^(Import|ExportNamed|ExportAll)Declaration$/.test(node.type) && (node.importKind ?? node.exportKind) !== 'type';
    const late = node.type === 'ImportExpression';
    const from = node.source?.value;
    if ((declared || late) && typeof from === 'string' && from.startsWith('.')) loads.files.push(join(dirname(file), from));
    const required = node.type === 'CallExpression' && node.callee.name === 'require';
    if ((late && typeof from !== 'string') || (declared && /^(node:)?module$/.test(from)) || required) loads.byHand = true;
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(program);
  return loads;
}

function reachedFrom(folder: string) {
  const seen = new Set<string>();
  const byHand: string[] = [];
  const pending = readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' }).map((file) => join(ROOT, folder, file));
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (seen.has(file) || !/\.tsx?$/.test(file)) continue;
    seen.add(file);
    const loads = loadsOf(file, readFileSync(file, 'utf8'));
    pending.push(...loads.files);
    if (loads.byHand) byHand.push(named(file));
  }
  return { files: [...seen].map(named).sort(), byHand: byHand.sort() };
}

// El adaptador de Codex solo ubica el programa nativo dentro de su paquete: no carga código.
const BY_HAND = ['src/server/adapters/codex.ts'];
const UNFOLLOWED = 'Una carga que la guardiana no puede seguir se revisa a mano y se anota en BY_HAND.';
const fromCatalog = (files: string[]) => files.filter((file) => file.startsWith('src/shared/texts/'));
// Las frases originales de los errores, cómo se unen cuando uno lleva varios adentro y el motor que las escribe: ninguno sabe qué idioma hay en pantalla.
const ORIGINALS = ['src/shared/texts/errors/es.ts', 'src/shared/texts/errors/kinds.ts', 'src/shared/texts/write.ts'];

test('la guardiana sigue lo que carga un módulo, deja pasar lo que es solo de tipos y avisa de lo que no puede seguir', () => {
  const at = join(ROOT, 'src/server/caso.ts');
  const source = `
    import type { A } from '../shared/a.ts';
    import { type B } from '../shared/b.ts';
    import { c } from './c.ts';
    import './d.ts';
    export { e } from './e.ts';
    export type { F } from './f.ts';
    export * from './g.ts';
    import manifest from '../../package.json' with { type: 'json' };
    import { readFileSync } from 'node:fs';
    import type { Module } from 'node:module';
    const late = () => import('./h.ts');
    const built = () => import('vite');
    quota.require(agentId);
  `;
  const { files, byHand } = loadsOf(at, source);
  assert.deepEqual(files.map(named), ['src/shared/b.ts', 'src/server/c.ts', 'src/server/d.ts', 'src/server/e.ts', 'src/server/g.ts', 'package.json', 'src/server/h.ts']);
  assert.equal(byHand, false);
  for (const code of ['const late = (path: string) => import(path);', "import { createRequire } from 'node:module';", "const found = require('./a.cjs');"]) {
    assert.equal(loadsOf(at, code).byHand, true, code);
  }
});

test('del catálogo, el servidor carga solo los errores originales y el motor, y no llega a los formatos de pantalla', () => {
  const { files, byHand } = reachedFrom('src/server');
  assert.ok(files.includes('src/shared/formats.ts'));
  assert.deepEqual(fromCatalog(files), ORIGINALS, 'Lo que queda en el registro y lo que lee un agente no sale del idioma de la pantalla.');
  assert.deepEqual(
    files.filter((file) => file !== 'src/shared/formats.ts' && /\b(displayFormats|setDisplayLanguage)\b/.test(readFileSync(join(ROOT, file), 'utf8'))),
    [],
    'El servidor y lo que comparte con la pantalla usan recordFormats, o reciben los formatos de quien los llama.',
  );
  assert.deepEqual(byHand, BY_HAND, UNFOLLOWED);
});

test('el escritorio, que aloja al servidor, carga del catálogo lo mismo que él', () => {
  const { files, byHand } = reachedFrom('src/desktop');
  assert.ok(files.includes('src/server/rooms.ts'));
  assert.deepEqual(fromCatalog(files), ORIGINALS, 'Cuando el escritorio pase al catálogo, lo que le entregue al servidor va como código y valores, nunca como texto ya escrito.');
  assert.deepEqual(byHand, BY_HAND, UNFOLLOWED);
});

const VARIABLE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z|127\.0\.0\.1:\d+/g;

async function played(t: TestContext, language: Language): Promise<Json> {
  setLanguage(language);
  const { rooms, room, adapter, addAgent, say, ended } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  adapter.scripts.push(async (turn) => void (await turn.say('Va mi parte.')));
  adapter.scripts.push(async (turn) => void (await turn.call('pass', {})));
  say('@Ana y @Beto opinen');
  await ended(2);
  const clientId = crypto.randomUUID();
  rooms.postMessage({ roomId: room.id, author: 'human', body: '@Ana y @Beto opinen por separado', blind: true, clientId });
  await ended(4);
  let reused: unknown;
  try {
    rooms.postMessage({ roomId: room.id, author: 'human', body: 'Otro texto con la misma clave', clientId });
  } catch (error) {
    reused = (error as RequestError).problem;
  }
  const read: Json = {};
  adapter.scripts.push(async (turn) => {
    read.page = await turn.call('read', { since: 0 });
    read.refused = await turn.call('doc_read', { section: 'No existe' });
    await turn.say('Leído.');
  });
  say('@Ana releé la sala');
  await ended(5);
  const told = adapter.turns.map(({ request }) => ({ system: request.system, prompt: request.prompt }));
  return JSON.parse(JSON.stringify({ told, read, reused, record: rooms.eventsSince(room.id, 0) }).replace(VARIABLE, '…'));
}

test('con otro idioma en pantalla, el registro y lo que lee un agente quedan igual', async (t) => {
  t.after(() => setLanguage('es'));
  const inSpanish = await played(t, 'es');
  const inEnglish = await played(t, 'en');
  assert.deepEqual(inEnglish, inSpanish);
  assert.equal(inSpanish.told.length, 5);
  assert.match(JSON.stringify(inSpanish.record), /Beto pasó/);
  const notices = inSpanish.read.page.events.filter((event: Json) => event.type === 'notice').map((event: Json) => event.body);
  assert.deepEqual(notices, ['Fin de la ronda a ciegas. Respondieron Ana y Beto.']);
  assert.equal(inSpanish.read.refused.error, 'No existe esa sección. Hay: [].');
  assert.deepEqual(inSpanish.reused, { message: 'Ese client_id ya se usó con otro mensaje.', code: 'client_id_reused' });
});
