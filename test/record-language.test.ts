import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test, type TestContext } from 'node:test';
import { parseSync } from 'vite';
import { watchRooms } from '../src/desktop/announcer.ts';
import { refusal, type RequestError } from '../src/server/errors.ts';
import { setLanguage, textsOf, type Language } from '../src/shared/texts/index.ts';
import { onEnd, until } from './helpers.ts';
import { setUp, type Json } from './moderator-setup.ts';

const ROOT = join(import.meta.dirname, '..');
const named = (file: string) => relative(ROOT, file).replaceAll('\\', '/');

interface Loads {
  files: string[];
  taken: Record<string, string[]>;
  byHand: boolean;
}

function nameOf(taken: any): string {
  if (taken.type === 'ImportNamespaceSpecifier') return '*';
  if (taken.type === 'ImportDefaultSpecifier') return 'default';
  const from = taken.imported ?? taken.local;
  return from.name ?? from.value;
}

function loadsOf(file: string, source: string): Loads {
  const { program, errors } = parseSync(file, source);
  assert.deepEqual(errors, [], file);
  const loads: Loads = { files: [], taken: {}, byHand: false };
  const visit = (node: any): void => {
    if (!node || typeof node.type !== 'string') return;
    const declared = /^(Import|ExportNamed|ExportAll)Declaration$/.test(node.type) && (node.importKind ?? node.exportKind) !== 'type';
    const late = node.type === 'ImportExpression';
    const from = node.source?.value;
    if ((declared || late) && typeof from === 'string' && from.startsWith('.')) {
      const loaded = join(dirname(file), from);
      loads.files.push(loaded);
      // Lo que no dice qué toma cuenta como todo: export * y una carga hecha más tarde.
      const names = node.specifiers ? node.specifiers.filter((each: any) => (each.importKind ?? each.exportKind) !== 'type').map(nameOf) : ['*'];
      loads.taken[loaded] = [...(loads.taken[loaded] ?? []), ...names];
    }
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

const isCode = (file: string) => /\.tsx?$/.test(file);
const sourcesIn = (folder: string) =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' }).filter(isCode).map((file) => join(ROOT, folder, file));

function reached(starts: string[], follows: (file: string) => boolean = () => true) {
  const seen = new Set<string>();
  const byHand: string[] = [];
  const pending = [...starts];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (seen.has(file) || !isCode(file)) continue;
    seen.add(file);
    const loads = loadsOf(file, readFileSync(file, 'utf8'));
    pending.push(...loads.files.filter(follows));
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
    import whole, * as all from './i.ts';
    import { part as other, type Shape } from './j.ts';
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
  const { files, taken, byHand } = loadsOf(at, source);
  assert.deepEqual(
    Object.entries(taken).map(([loaded, names]) => [named(loaded), names.join()]),
    [
      ['src/shared/b.ts', ''],
      ['src/server/c.ts', 'c'],
      ['src/server/d.ts', ''],
      ['src/server/i.ts', 'default,*'],
      ['src/server/j.ts', 'part'],
      ['src/server/e.ts', 'e'],
      ['src/server/g.ts', '*'],
      ['package.json', 'default'],
      ['src/server/h.ts', '*'],
    ],
  );
  assert.deepEqual(files.map(named), Object.keys(taken).map(named));
  assert.equal(byHand, false);
  for (const code of ['const late = (path: string) => import(path);', "import { createRequire } from 'node:module';", "const found = require('./a.cjs');"]) {
    assert.equal(loadsOf(at, code).byHand, true, code);
  }
});

// Cada archivo por separado, sin entrar en los de las carpetas que se le pasan: lo que carga uno no se le cuenta a quien lo usa.
const takesPhrases = (file: string, apart: string[]) => fromCatalog(reached([file], (loaded) => !apart.includes(loaded)).files).some((text) => !ORIGINALS.includes(text));
// Quien cambia a la vez los textos y los formatos de quien muestra algo.
const SWITCH = 'src/shared/texts/index.ts';

const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');

function takenFromCatalog(file: string): Record<string, string> {
  const { taken } = loadsOf(join(ROOT, file), read(file));
  const each = Object.entries(taken).map(([loaded, names]) => [named(loaded), names.sort().join()] as const);
  return Object.fromEntries(each.filter(([loaded]) => fromCatalog([loaded]).length > 0 && !ORIGINALS.includes(loaded)));
}

test('en el servidor, solo llegan al catálogo por su cuenta quien le dice el idioma a la pantalla, quien abre la base, quien resuelve el idioma de la instalación, quien escribe los rechazos con código, quien escribe el registro, quien le escribe a un agente y los dos comandos de la terminal', () => {
  const server = sourcesIn('src/server');
  const { files, byHand } = reached(server);
  assert.ok(files.includes('src/shared/formats.ts'));
  assert.deepEqual(
    server.filter((file) => takesPhrases(file, server)).map(named),
    ['src/server/agente.ts', 'src/server/agentText.ts', 'src/server/app.ts', 'src/server/db.ts', 'src/server/errors.ts', 'src/server/installation.ts', 'src/server/main.ts', 'src/server/recordText.ts'],
    'Lo demás del servidor no toma frases por su cuenta. Los avisos del registro se los pide a quien lo escribe, y lo que lee un agente, a quien le escribe.',
  );
  assert.deepEqual(
    ['src/server/agentText.ts', 'src/server/agente.ts', 'src/server/app.ts', 'src/server/db.ts', 'src/server/errors.ts', 'src/server/main.ts', 'src/server/recordText.ts'].map(takenFromCatalog),
    [{ [SWITCH]: 'texts' }, { [SWITCH]: 'texts' }, { [SWITCH]: 'currentLanguage' }, { [SWITCH]: 'ORIGINAL,texts' }, { [SWITCH]: 'texts' }, { [SWITCH]: 'texts' }, { [SWITCH]: 'LANGUAGES,currentLanguage,texts' }],
    'De esos ocho, uno toma solo un dato: el idioma en curso. Frases toman quien resuelve el idioma, quien le escribe a un agente, los dos comandos de la terminal, quien abre la base, que además anota el original, quien escribe los rechazos y quien escribe el registro, que además pide el idioma en curso para los formatos.',
  );
  const partsTaken = (file: string) => [...new Set(read(file).match(/\btexts\(\)\.\w+/g))];
  assert.deepEqual(
    ['src/server/agentText.ts', 'src/server/agente.ts', 'src/server/db.ts', 'src/server/errors.ts', 'src/server/main.ts', 'src/server/recordText.ts'].map(partsTaken),
    [['texts().forAgents'], ['texts().terminal'], ['texts().database'], ['texts().errors'], ['texts().terminal'], ['texts().record']],
    'Cada uno toma del catálogo solo su parte: lo que lee un agente, lo que se lee en la terminal, lo que no deja abrir la base, los rechazos y el registro.',
  );
  const askedFormats = /\b(displayFormats|setDisplayLanguage|formatsFor)\b/;
  assert.deepEqual(
    files.filter((file) => ![SWITCH, 'src/shared/formats.ts'].includes(file) && askedFormats.test(read(file))),
    ['src/server/recordText.ts'],
    'El servidor y lo que comparte con la pantalla usan recordFormats, o reciben los formatos de quien los llama. Solo quien escribe el registro pide los del idioma de la instalación.',
  );
  assert.deepEqual(
    read('src/server/recordText.ts').match(new RegExp(`${askedFormats.source}\\(.*`, 'g')),
    ['formatsFor(LANGUAGES[currentLanguage()].tag, REGION);'],
    'Los pide con la región aparte, y no por los que sigue la pantalla.',
  );
  assert.deepEqual(byHand, BY_HAND, UNFOLLOWED);
});

test('en el escritorio, que aloja al servidor, solo llegan al catálogo por su cuenta quien escribe los avisos y quien abre los diálogos', () => {
  const desktop = sourcesIn('src/desktop');
  const { files, byHand } = reached(desktop);
  assert.ok(files.includes('src/server/rooms.ts'));
  assert.deepEqual(byHand, BY_HAND, UNFOLLOWED);
  // No ve lo que un archivo del escritorio le pasa a otro: eso se mira a mano. Los del servidor tienen su propia lista.
  assert.deepEqual(
    desktop.filter((file) => takesPhrases(file, [...desktop, ...sourcesIn('src/server')])).map(named),
    ['src/desktop/announcer.ts', 'src/desktop/dialogs.ts'],
    'Quien arranca el servidor no toma frases del catálogo por su cuenta: se las pide a esos dos, y el idioma lo toma del servidor.',
  );
});

// Lo que escribe con el idioma en curso. Si corre mientras se carga un módulo, deja fijo el idioma de ese momento, que es anterior al de la instalación.
const FOLLOW_LANGUAGE = ['refusal', 'texts', 'currentLanguage', 'documentLanguage', 'displayFormats'];
// Llaman en el acto a la función que reciben.
const RUNS_ITS_ARGUMENT = ['map', 'flatMap', 'filter', 'forEach', 'reduce', 'reduceRight', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'sort', 'toSorted', 'from', 'replace', 'replaceAll'];
// Puntos de entrada: resuelven el idioma antes de escribir. Ese orden se mira a mano.
const ADOPT_FIRST = [
  'src/desktop/main.ts: openDesktop',
  'src/server/agente.ts: Agents',
  'src/server/agente.ts: db',
  'src/server/agente.ts: openDatabase',
  'src/server/agente.ts: texts',
  'src/server/agente.ts: texts',
  'src/server/main.ts: startServer',
  'src/server/main.ts: texts',
  'src/server/main.ts: texts',
];
const WRAPS = /^(ParenthesizedExpression|TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|ChainExpression)$/;

interface Unit {
  follows: string[];
  calls: { key: string; as: string }[];
}

const isFunction = (node: any): boolean => /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node?.type);
const bare = (node: any): any => (WRAPS.test(node?.type) ? bare(node.expression) : node);
const partsOf = (node: any): [string, any][] =>
  Object.entries(node).flatMap(([field, value]) => [value].flat().filter((each: any) => typeof each?.type === 'string').map((each): [string, any] => [field, each]));
const calleeOf = (node: any): any => bare(node.type === 'TaggedTemplateExpression' ? node.tag : /^(Call|New)Expression$/.test(node.type) ? node.callee : undefined);

// Cada declaración de un módulo es una unidad, y cuenta todo lo que tiene adentro, corra o no al usarla. Lo que corre al cargar el módulo es otra, sin lo que queda para después.
function unitsOf(file: string, source: string) {
  const { program, errors } = parseSync(file, source);
  assert.deepEqual(errors, [], file);
  const imported = new Map<string, { name: string; file: string | null }>();
  const declared = new Map<string, any>();
  const byHand: string[] = [];
  for (const statement of program.body as any[]) {
    const from = statement.source?.value;
    const ownCode = typeof from === 'string' && from.startsWith('.') && isCode(from);
    const real = (statement.importKind ?? statement.exportKind) !== 'type';
    if (statement.type === 'ImportDeclaration' && real) {
      for (const each of statement.specifiers.filter((one: any) => one.importKind !== 'type')) {
        if (each.type === 'ImportSpecifier') imported.set(each.local.name, { name: nameOf(each), file: ownCode ? join(dirname(file), from) : null });
        else if (ownCode) byHand.push(`${named(file)}: importa entero ${from}`);
      }
    } else if (ownCode && real) byHand.push(`${named(file)}: reexporta ${from}`);
    if (statement.type === 'ExportDefaultDeclaration') byHand.push(`${named(file)}: exporta sin nombre`);
    const made = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (/^(Function|Class)Declaration$/.test(made?.type)) declared.set(made.id.name, made);
    if (made?.type === 'VariableDeclaration') for (const { id, init } of made.declarations) if (id.type === 'Identifier' && init) declared.set(id.name, init);
  }
  const note = (unit: Unit, callee: any): void => {
    if (callee?.type === 'MemberExpression' && !callee.computed && FOLLOW_LANGUAGE.includes(callee.property.name)) return void unit.follows.push(callee.property.name);
    let base = callee;
    while (base?.type === 'MemberExpression') base = bare(base.object);
    if (base?.type !== 'Identifier') return;
    const source = imported.get(base.name);
    const name = source?.name ?? base.name;
    if (base === callee && FOLLOW_LANGUAGE.includes(name)) unit.follows.push(name);
    else if (source?.file) unit.calls.push({ key: `${source.file}#${name}`, as: base.name });
    else if (!source && declared.has(name)) unit.calls.push({ key: `${file}#${name}`, as: name });
  };
  const whole = (node: any, unit: Unit): Unit => {
    note(unit, calleeOf(node) ?? bare(node.superClass));
    for (const [, part] of partsOf(node)) whole(part, unit);
    return unit;
  };
  const load: Unit = { follows: [], calls: [] };
  const visit = (node: any, later: boolean, atOnce: boolean): void => {
    if (WRAPS.test(node.type)) return visit(node.expression, later, atOnce);
    const waits = later || (isFunction(node) && !atOnce);
    const callee = calleeOf(node);
    if (!waits) note(load, callee);
    const runsArguments = (callee?.type === 'MemberExpression' && !callee.computed && RUNS_ITS_ARGUMENT.includes(callee.property.name)) || (node.type === 'NewExpression' && callee?.name === 'Promise');
    for (const [field, part] of partsOf(node)) {
      const ownValue = /^(PropertyDefinition|AccessorProperty)$/.test(node.type) && !node.static && field === 'value';
      visit(part, waits || ownValue, isFunction(bare(part)) && (field === 'callee' || (field === 'arguments' && runsArguments)));
    }
  };
  visit(program, false, false);
  return { load, byHand, units: [...declared].map(([name, node]): [string, Unit] => [`${file}#${name}`, whole(node, { follows: [], calls: [] })]) };
}

function writtenOnLoad(sources: Record<string, string>): string[] {
  const modules = Object.entries(sources).map(([file, source]) => ({ file, ...unitsOf(file, source) }));
  const units = new Map(modules.flatMap((each) => each.units));
  const reaches = (key: string, seen = new Set<string>()): string | undefined => {
    if (seen.has(key)) return undefined;
    seen.add(key);
    const unit = units.get(key);
    return unit && (unit.follows[0] ?? unit.calls.map((call) => reaches(call.key, seen)).find(Boolean));
  };
  return modules.flatMap(({ file, load, byHand }) => {
    const through = load.calls.flatMap(({ key, as }) => [reaches(key)].flatMap((found) => (found ? [`${as} → ${found}`] : [])));
    return [...byHand, ...[...load.follows, ...through].map((found) => `${named(file)}: ${found}`)];
  });
}

test('ningún módulo pide el idioma en curso mientras se carga, tampoco por una función o una clase del proyecto que use en ese momento', () => {
  const at = (name: string) => join(ROOT, 'src/server', name);
  const found = writtenOnLoad({
    [at('caso.ts')]: `
      import { texts as said, textsOf } from '../shared/texts/index.ts';
      import { Held, KINDS, label, late } from './otro.ts';
      const fixed = refusal(409, 'room_stopped');
      const renamed = said().errors;
      const member = catalog.currentLanguage();
      const atOnce = (() => documentLanguage())();
      const each = KINDS.map((kind) => displayFormats().number(kind));
      const made = label();
      const held = new Child();
      class Child extends Held {}
      class Own { static now = texts(); then = currentLanguage(); [documentLanguage()] = 1; said() { return displayFormats(); } }
      const waits = [late, () => texts(), function () { return texts(); }];
      export const built = refusals(errors, () => texts().errors);
      export const english = textsOf('en');
    `,
    [at('otro.ts')]: `
      export const KINDS = [1];
      export const late = () => texts();
      const pick = () => texts().errors;
      export function label(value = pick()) { return value; }
      export class Held { problem = refusal(409, 'room_stopped'); }
    `,
    [at('formas.ts')]: `
      import whole from './otro.ts';
      import * as all from './otro.ts';
      import data from '../../package.json';
      import type { Held } from './otro.ts';
      export { late } from './otro.ts';
      export * from './otro.ts';
      export default 1;
    `,
  });
  assert.deepEqual(found, [
    ...['refusal', 'texts', 'currentLanguage', 'documentLanguage', 'displayFormats', 'texts', 'documentLanguage', 'label → texts', 'Child → refusal'].map((each) => `src/server/caso.ts: ${each}`),
    ...['importa entero ./otro.ts', 'importa entero ./otro.ts', 'reexporta ./otro.ts', 'reexporta ./otro.ts', 'exporta sin nombre'].map((each) => `src/server/formas.ts: ${each}`),
  ]);
  const sources = ['src/server', 'src/desktop', 'src/shared', 'src/web'].flatMap(sourcesIn);
  assert.ok(sources.length > 150);
  assert.deepEqual(
    writtenOnLoad(Object.fromEntries(sources.map((file) => [file, readFileSync(file, 'utf8')]))).map((each) => each.replace(/ → .*/, '')).sort(),
    ADOPT_FIRST,
    'Un punto de entrada que resuelve el idioma antes de escribir se suma a la lista. Si es una forma de importar o exportar que la guardiana no sigue, usá nombres o enseñale a seguirla.',
  );
});

const VARIABLE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z|127\.0\.0\.1:\d+/g;

async function played(t: TestContext, language: Language): Promise<{ kept: Json; announced: string[][] }> {
  setLanguage(language);
  const { rooms, room, adapter, moderator, addAgent, say, ended } = await setUp(t);
  const announced: string[][] = [];
  onEnd(t, watchRooms(rooms, ({ title, body }) => announced.push([title, body])));
  addAgent('Ana');
  addAgent('Beto');
  moderator.setMuted(room.id, addAgent('Caro'), true);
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
    read.coded = [
      await turn.call('doc_read', { section: 'No existe' }),
      await turn.call('attachment_get', { id: 'no-existe' }),
      await turn.call('send', { body: 'Leído.', ask: ' ' }),
      await turn.call('doc_patch', { section: 'Idea', content: '## Uno\n\na\n\n## Dos\n\nb', reason: 'Dos títulos' }),
    ];
    await turn.call('send', { body: 'Leído.', ask: 'Elegir A o B' });
  });
  say('@Ana releé la sala; @Caro, vos también');
  await ended(5);
  adapter.scripts.push(async (turn) => void (await turn.call('pass', {})));
  say('@Beto ¿algo más?');
  await ended(6);
  await until(() => announced.length === 4);
  adapter.scripts.push(async () => ({ ok: false, error: refusal(409, 'program_not_found', { program: 'Claude Code', command: 'claude' }).message, exitCode: null }));
  say('@Ana seguí');
  await ended(7);
  rooms.retryTurn(room.id, rooms.eventsSince(room.id, 0).find(({ type }) => type === 'error')!.turn!.id);
  await ended(8);
  await until(() => announced.length === 6);
  const told = adapter.turns.map(({ request }) => ({ system: request.system, prompt: request.prompt }));
  return { kept: JSON.parse(JSON.stringify({ told, read, reused, record: rooms.eventsSince(room.id, 0) }).replace(VARIABLE, '…')), announced };
}

test('con la instalación en otro idioma, salen en ese los rechazos con código, los avisos del escritorio, el registro y lo que lee un agente en cada turno', async (t) => {
  t.after(() => setLanguage('es'));
  const { kept: inSpanish, announced: announcedInSpanish } = await played(t, 'es');
  const { kept: inEnglish, announced: announcedInEnglish } = await played(t, 'en');
  const notFound = {
    es: 'No encontré Claude Code. Instalalo y comprobá que "claude" funcione en una terminal.',
    en: 'Claude Code was not found. Install it and check that "claude" works in a terminal.',
  };
  const failed = { es: `Ana no pudo responder. ${notFound.es}`, en: `Ana couldn't answer. ${notFound.en}` };
  const passed = { es: 'Beto pasó: no tiene nada que agregar.', en: 'Beto passed: nothing to add.' };
  const muted = { es: 'Caro está en silencio: no va a responder.', en: "Caro is muted: it won't answer." };
  const silenced = { es: 'Caro queda en silencio.', en: 'Caro is now muted.' };
  const blindOver = { es: 'Fin de la ronda a ciegas. Respondieron Ana y Beto.', en: 'The blind round is over. Ana and Beto answered.' };
  const retried = { es: 'Reintento del turno de Ana.', en: "Retrying Ana's turn." };
  const fromCatalog = Object.entries({ failed, passed, muted, silenced, blindOver, retried });
  const withCode = ({ read, reused }: Json) => [...read.coded, reused];
  const rest = ({ read, record }: Json, language: 'es' | 'en'): Json =>
    JSON.parse(JSON.stringify({ read: { ...read, coded: null }, record }), (key, value) => {
      if (key === 'from' && value.kind === 'system') return { ...value, name: '…' };
      return typeof value === 'string' ? fromCatalog.reduce((text, [name, said]) => text.replaceAll(said[language], `…${name}`), value) : value;
    });
  assert.deepEqual(rest(inEnglish, 'en'), rest(inSpanish, 'es'));
  const systemNames = ({ read }: Json) => [...new Set(read.page.events.filter(({ from }: Json) => from.kind === 'system').map(({ from }: Json) => from.name))];
  assert.deepEqual([systemNames(inSpanish), systemNames(inEnglish)], [['Sistema'], ['System']]);
  const fixedLines = ({ told }: Json) => new Set<string>(told.flatMap(({ prompt }: Json) => prompt.split('\n')).filter((line: string) => !line.startsWith('{')));
  const [linesInSpanish, linesInEnglish] = [fixedLines(inSpanish), fixedLines(inEnglish)];
  assert.deepEqual([...linesInEnglish].filter((line) => linesInSpanish.has(line)), [], 'Ningún renglón de las instrucciones de un turno sale igual en los dos idiomas.');
  assert.deepEqual(
    [inSpanish, inEnglish].map(({ told }) => told[0].prompt.split('\n')[0]),
    ['Sala: "Pruebas". Participantes: Nico (persona), Ana (vos), Beto (agente), Caro (agente, en silencio).', 'Room: "Pruebas". Participants: Nico (person), Ana (you), Beto (agent), Caro (agent, muted).'],
  );
  assert.deepEqual(
    [inSpanish, inEnglish].map(({ told }) => [...new Set(told.map(({ system }: Json) => system))]),
    [[textsOf('es').forAgents.turn.system], [textsOf('en').forAgents.turn.system]],
  );
  const bodies = ({ record }: Json, kind: (event: Json) => boolean) => record.filter(kind).map(({ body }: Json) => body);
  const isFailure = ({ type }: Json) => type === 'error';
  const isPass = ({ notice }: Json) => notice?.code === 'turn_passed';
  const isMute = ({ type }: Json) => type === 'mute';
  assert.deepEqual([bodies(inSpanish, isFailure), bodies(inEnglish, isFailure)], [[failed.es], [failed.en]]);
  assert.deepEqual([bodies(inSpanish, isPass), bodies(inEnglish, isPass)], [[passed.es, passed.es], [passed.en, passed.en]]);
  assert.deepEqual([bodies(inSpanish, isMute), bodies(inEnglish, isMute)], [[silenced.es], [silenced.en]]);
  const lastFour = ({ record }: Json) => record.slice(-4).map(({ type, body }: Json) => [type, body]);
  const afterRetrying = (retry: string) => [['retry', retry], ['turn_start', null], ['message', 'listo'], ['turn_end', null]];
  assert.deepEqual([lastFour(inSpanish), lastFour(inEnglish)], [afterRetrying(retried.es), afterRetrying(retried.en)]);
  assert.deepEqual(withCode(inSpanish), [
    { error: 'No existe esa sección. Hay: [].' },
    { error: 'Esa imagen no existe en esta sala.' },
    { error: 'El pedido está vacío: no se publicó nada. Escribí en ask qué necesitás de la persona, o no lo mandes.' },
    { error: 'content lleva una sola sección, sin otros títulos ##. Para subtítulos usá ###.' },
    { message: 'Ese client_id ya se usó con otro mensaje.', code: 'client_id_reused' },
  ]);
  assert.deepEqual(withCode(inEnglish), [
    { error: "That section doesn't exist. Existing sections: []." },
    { error: "That image doesn't exist in this room." },
    { error: "The request is empty: nothing was posted. Write in ask what you need from the person, or leave ask out." },
    { error: 'content must hold a single section, with no other ## headings. For subheadings, use ###.' },
    { message: 'That client_id was already used with another message.', code: 'client_id_reused' },
  ]);
  const fromTheRoom = [['Pruebas', 'Ana: Va mi parte.'], ['Pruebas', 'Beto: listo']];
  const afterFailing = (failure: string) => [['Pruebas', failure], ['Pruebas', 'Ana: listo']];
  assert.deepEqual(announcedInSpanish, [...fromTheRoom, ['Ana te pide algo', 'Elegir A o B\nPruebas'], ['Pruebas', 'Los agentes terminaron.'], ...afterFailing(failed.es)]);
  assert.deepEqual(announcedInEnglish, [...fromTheRoom, ['Ana asks you for something', 'Elegir A o B\nPruebas'], ['Pruebas', 'The agents have finished.'], ...afterFailing(failed.en)]);
  assert.equal(inSpanish.told.length, 8);
  const noticesRead = ({ read }: Json) => read.page.events.filter(({ type }: Json) => type === 'notice').map(({ body }: Json) => body);
  assert.deepEqual([noticesRead(inSpanish), noticesRead(inEnglish)], [[blindOver.es, muted.es], [blindOver.en, muted.en]]);
});
