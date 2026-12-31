import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { parseSync } from 'vite';

const TECHNICAL = /^(on[A-Z].*|className|key|type|role|id|titleId|describedBy|htmlFor|name|kind|href|src|rel|target|state|popover|selector|d|fill|stroke|strokeLinecap|strokeLinejoin|loading|data-.*|aria-(hidden|live|haspopup|controls|describedby|labelledby|current|expanded|selected|pressed|checked|modal|autocomplete))$/;
const LETTER = /\p{L}/u;
const DIRECTION = /^(ltr|rtl|auto)$/;
// Lo que reciben es un selector o una consulta de CSS. Un método, solo si se lo llama por su nombre.
const CSS_METHOD = /^(querySelector(All)?|closest|matches|matchMedia)$/;
const CSS_FUNCTION = /^(matchMedia|useMedia|focusFirst)$/;
// Lo que reciben es SQL: ahí solo puede leerse lo que va entre comillas simples.
const SQL_METHOD = /^(prepare|exec)$/;
const SQL_TEXT = /'([^']*)'/g;
const JSON_PATH = /^\$(\.\w+)+$/;

function looksWritten(text: string): boolean {
  if (!LETTER.test(text) || JSON_PATH.test(text)) return false;
  if (/\s/.test(text)) return true;
  if (/^[a-z0-9_.:/#@%+*=,;()[\]<>|&!?'"`~^$\\-]+$/.test(text)) return false;
  if (/^[A-Za-z][A-Za-z0-9]*([A-Z][a-z0-9]+)+$/.test(text) || /^[A-Z0-9_]+$/.test(text)) return false;
  return true;
}

// Una ayuda, no una garantía: fuera del JSX no ve una palabra suelta en minúscula y sin tilde, una sigla, un nombre con mayúsculas en el medio ni una palabra sola que se compara.
// En un SQL tampoco ve un texto entre comillas que una interpolación parte en dos.
function looseTexts(path: string, source: string, queries: string[] = []): string[] {
  const { program, errors } = parseSync(path, source);
  assert.deepEqual(errors, [], path);
  const found: string[] = [];
  const named = new Set<string>();
  const visit = (node: any, inherited: string | null, shown: boolean, compared: boolean): void => {
    if (!node || typeof node.type !== 'string') return;
    const query = node.type === 'VariableDeclarator' && queries.includes(node.id.name);
    if (query) named.add(node.id.name);
    const attribute = query ? 'sql' : inherited;
    if (node.type === 'ImportDeclaration' || (node.type.startsWith('TS') && !['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(node.type))) return;
    if (node.type === 'JSXText' && LETTER.test(node.value)) found.push(node.value.trim());
    const text = node.type === 'Literal' ? node.value : node.type === 'TemplateElement' ? node.value.cooked : null;
    if (typeof text === 'string' && attribute === 'sql') {
      found.push(...[...text.matchAll(SQL_TEXT)].map(([, quoted]) => quoted!).filter(looksWritten));
    } else if (typeof text === 'string' && LETTER.test(text) && !(attribute && TECHNICAL.test(attribute)) && !(attribute === 'dir' && DIRECTION.test(text))) {
      const comparedWord = compared && !/\s/.test(text);
      if (shown || attribute ? !compared : looksWritten(text) && !comparedWord) found.push(text);
    }
    const apart = ['JSXElement', 'CallExpression', 'ArrowFunctionExpression', 'FunctionExpression'].includes(node.type);
    const callee = node.type === 'CallExpression' ? node.callee : null;
    const method = callee?.type === 'MemberExpression' && !callee.computed ? String(callee.property.name) : null;
    const takesCss = callee?.type === 'MemberExpression' ? method !== null && CSS_METHOD.test(method) : CSS_FUNCTION.test(callee?.name ?? '');
    const takesSql = method !== null && SQL_METHOD.test(method);
    const inAttribute = node.type === 'JSXAttribute' ? String(node.name.name) : takesSql ? 'sql' : takesCss ? 'selector' : apart ? null : attribute;
    const isShown = node.type === 'JSXExpressionContainer' ? attribute === null : apart ? false : shown;
    const asksIfIncluded = node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.property.name === 'includes';
    const isCompared = node.type === 'TemplateLiteral' ? compared : asksIfIncluded || (node.type === 'BinaryExpression' && ['===', '!==', '==', '!='].includes(node.operator));
    for (const [key, value] of Object.entries(node)) {
      if (key === 'type' || (node.type === 'Property' && key === 'key' && !node.computed) || (node.type === 'SwitchCase' && key === 'test')) continue;
      // El nombre de una propiedad no se muestra por estar dentro de un atributo.
      const names = node.type === 'Property' && key === 'key';
      const below = (child: unknown) => (names ? visit(child, null, false, false) : visit(child, inAttribute, isShown, isCompared));
      if (Array.isArray(value)) value.forEach(below);
      else if (value && typeof value === 'object') below(value);
    }
  };
  visit(program, null, false, false);
  assert.deepEqual(queries.filter((name) => !named.has(name)), [], path);
  return found;
}

test('el detector de texto suelto ve lo que lee la persona y deja pasar lo técnico', () => {
  const seen = (code: string) => looseTexts('caso.tsx', `const x = ${code};`);
  assert.deepEqual(seen(`<p>Hola</p>`), ['Hola']);
  assert.deepEqual(seen(`<p>{'vos'}</p>`), ['vos']);
  assert.deepEqual(seen(`<p>{own ? 'vos' : name}</p>`), ['vos']);
  assert.deepEqual(seen(`<button title="cortar" aria-label={busy ? 'espera' : 'listo'} />`), ['cortar', 'espera', 'listo']);
  assert.deepEqual(seen(`{ did: 'leyó' }`), ['leyó']);
  assert.deepEqual(seen(`{ did: 'Cortar' }`), ['Cortar']);
  assert.deepEqual(seen('`Van ${count} mensajes`'), ['Van ', ' mensajes']);
  assert.deepEqual(seen(`<p className="now quiet" role="status" key="a">{kind === 'resume' && <b />}</p>`), []);
  assert.deepEqual(seen(`{ kind: 'resume', path: \`/api/rooms/\${id}/events\` }`), []);
  assert.deepEqual(seen(`<p>{label(kind === 'limit' ? 'tope' : 'pausa')}</p>`), []);
  assert.deepEqual(seen('<button title={`cortar`} />'), ['cortar']);
  assert.deepEqual(seen('<p>{`hola`}</p>'), ['hola']);
  assert.deepEqual(seen('<p className={`now quiet`} />'), []);
  assert.deepEqual(seen('<p>{kind === `en pausa` && <b />}</p>'), []);
  assert.deepEqual(seen(`event.key === 'Enter' || event.key !== 'Tab' || message.includes('Atención')`), []);
  assert.deepEqual(seen(`message === 'No existe esa sala.' || message.includes('No existe')`), ['No existe esa sala.', 'No existe']);
  assert.deepEqual(seen(`<p>{types.includes('Files') ? 'Soltá' : 'Arrastrá'}</p>`), ['Soltá', 'Arrastrá']);
  assert.deepEqual(seen(`<textarea aria-autocomplete="list" />`), []);
  assert.deepEqual(seen(`<Dialog titleId="go-to-room-title" describedBy="go-to-room-text"><Glyph kind="turn" /><div popover="auto" /></Dialog>`), []);
  assert.deepEqual(seen(`document.querySelector<HTMLElement>('dialog[open], :popover-open')?.closest(wide ? '.side .list' : 'li > a')`), []);
  assert.deepEqual(seen(`useMedia('(max-width: 900px)') && node.matches(label('Dos palabras'))`), ['Dos palabras']);
  assert.deepEqual(seen(`<p>{matches('Faltan datos')}{rules[closest]('Otro texto')}</p>`), ['Faltan datos', 'Otro texto']);
  assert.deepEqual(seen(`<i style={{ ['--agent' as string]: color, ['--caption' as string]: '"Subiendo imagen"' }} />`), ['"Subiendo imagen"']);
  assert.deepEqual(seen(`<svg viewBox="0 0 10 10" fill="none" stroke="currentColor"><path d="M1.5 3.5 5 7l3.5-3.5" /><title>Abrir</title></svg>`), ['Abrir']);
  assert.deepEqual(seen(`<img src={url} alt="Imagen adjunta" loading="lazy" />`), ['Imagen adjunta']);
  assert.deepEqual(seen(`<p title="Carpeta"><bdi dir="ltr">{folder}</bdi></p>`), ['Carpeta']);
  assert.deepEqual(seen(`<FolderName dir="Carpeta del proyecto" />`), ['Carpeta del proyecto']);
  assert.deepEqual(seen(`<path strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><title>Punta redonda</title></path>`), ['Punta redonda']);
  assert.deepEqual(seen(`focusFirst([START, '#room-panel [aria-selected="true"]']) || focusLast(['#room-panel [aria-selected="true"]'])`), ['#room-panel [aria-selected="true"]']);
  assert.deepEqual(seen(`this.#db.prepare('SELECT name FROM agents WHERE id = ?').get(id) ?? db.exec('DROP TABLE settings') ?? prepare('Dos palabras')`), ['Dos palabras']);
  assert.deepEqual(seen("db.prepare(`UPDATE events SET body = 'El turno terminó.' WHERE type = 'turn_end' AND seq = ${seq}`).run(label('Otro texto'))"), ['El turno terminó.', 'Otro texto']);
  assert.deepEqual(seen("db.prepare(`SELECT json_extract(meta, '$.formerName') FROM events WHERE body = 'Dos palabras'`).get(path('$.outside.echoOf'), label('$.dos palabras'))"), ['Dos palabras', '$.dos palabras']);
  const inModule = (queries: string[], ...lines: string[]) => looseTexts('caso.ts', lines.join('\n'), queries);
  const fragments = ["const KINDS = `e.type IN ('message', 'Dos palabras')`;", 'export const WOKEN = `(${KINDS} OR e.seq > 0)`;', "const START = 'Fin de algo';", "const APART = `e.type = 'x' OR e.seq > 0`;"];
  assert.deepEqual(inModule(['KINDS', 'WOKEN'], ...fragments), ['Dos palabras', 'Fin de algo', "e.type = 'x' OR e.seq > 0"]);
  assert.throws(() => inModule(['KINDS', 'OTHER'], ...fragments), { actual: ['OTHER'] });
  assert.deepEqual(inModule([], "const label = 'Abrir sala';", '/sala/.exec(label);', 'db.prepare(label);', 'db.prepare(`SELECT 1 AS "${label}"`);'), ['Abrir sala']);
});

// Lo que la app escribe por la persona espera la decisión de si sigue al idioma de la pantalla: el nombre que se le propone a la primera sala, el saludo al primer agente,
// los roles de ejemplo, lo que se le pide a quien recién entró y el pedido de un ajuste para un archivo.
const WRITTEN_FOR_YOU = {
  'src/web/Welcome.tsx': ['Primera sala'],
  'src/web/App.tsx': [' presentate y contame qué podés hacer en esta sala.'],
  'src/web/Chat.tsx': [', retomá mi último mensaje.'],
  'src/web/AgentRole.tsx': [
    'Proponé soluciones concretas, con sus ventajas y riesgos. La decisión final es de la persona.',
    'Revisá lo que proponen los demás: buscá errores, supuestos falsos y casos que falten. Si algo está bien, decilo sin inventar objeciones.',
  ],
  'src/web/prepared.ts': ['En', ', en'],
};
// Lo que se escribe en una terminal va igual en cualquier idioma.
const COMMANDS = {
  'src/web/connectionText.ts': [
    'claude mcp add --scope user --transport http ',
    'claude mcp remove --scope user ',
    'claude mcp get ',
    'codex mcp add ',
    ' --url ',
    'codex mcp remove ',
    'codex mcp get ',
  ],
};
// Selectores, clases y estilos que el detector no distingue de una frase.
const CSS = {
  'src/web/focus.ts': ['.no-agents .primary, .composer textarea'],
  'src/web/searchText.ts': ['p, li, pre, td, th, h1, h2, h3, h4, h5, h6, blockquote, .message-author'],
  'src/web/useSide.ts': [' side-closed', ' side-drawer'],
  'src/web/mentions.ts': ['color: '],
};
// La invitación está escrita para un agente: espera la decisión de si se ofrece en otro idioma. Sus textos se cuentan, para que no entre otro sin que se note.
const READ_BY_AGENTS = { 'src/web/invitationText.ts': 11 };
// El detector solo lee .ts y .tsx: lo demás se mira a mano.
const NOT_CODE = ['src/web/index.html', 'src/web/styles.css', 'src/web/tsconfig.json'];

const ROOT = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const filesIn = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();
const isCode = (name: string) => /\.tsx?$/.test(name);

test('el recorrido de una carpeta trae sus archivos y los de sus subcarpetas, y como código cuentan los .ts y los .tsx', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'salas-pantalla-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, 'zona/parte'), { recursive: true });
  for (const name of ['zona/parte/f.ts', 'zona/e.json', 'zona/d.tsx', 'c.css', 'b.tsx', 'a.ts']) writeFileSync(join(folder, name), '');
  assert.deepEqual(filesIn(folder), ['a.ts', 'b.tsx', 'c.css', 'zona/d.tsx', 'zona/e.json', 'zona/parte/f.ts']);
  assert.deepEqual(filesIn(folder).filter(isCode), ['a.ts', 'b.tsx', 'zona/d.tsx', 'zona/parte/f.ts']);
});

test('en la pantalla no queda texto suelto: lo que no va al catálogo está a la vista, archivo por archivo', () => {
  const screen = filesIn(join(ROOT, 'src/web')).map((name) => `src/web/${name}`);
  assert.deepEqual(screen.filter((path) => !isCode(path)), NOT_CODE);
  const loose = screen.filter((path) => isCode(path) && !Object.hasOwn(READ_BY_AGENTS, path)).map((path) => [path, looseTexts(path, read(path))] as const);
  assert.deepEqual(Object.fromEntries(loose.filter(([, texts]) => texts.length > 0)), { ...WRITTEN_FOR_YOU, ...COMMANDS, ...CSS });
  for (const [path, count] of Object.entries(READ_BY_AGENTS)) assert.equal(looseTexts(path, read(path)).length, count, path);
});

// El escritorio. Lo que va a la consola lo lee quien desarrolla.
const LOGS = {
  'src/desktop/desktop.ts': ['No se pudo abrir la sala del aviso:', 'Windows no pudo mostrar el aviso:'],
  'src/desktop/shortcut.ts': ['Creado: ', 'No se pudo crear: '],
  'src/desktop/window-state.ts': ['No se pudo guardar la posición de la ventana:'],
};
// Nadie lo lee: la marca con la que un aviso reemplaza a otro, el XML que lo arma, el código que corre en la página y las carpetas de Windows.
const NOT_SHOWN = {
  'src/desktop/announcer.ts': [' propuesta de ', ' corrida', ' pedido de '],
  'src/desktop/desktop.ts': ['location.hash = '],
  'src/desktop/shortcut.ts': ['Microsoft', 'Windows', 'Start Menu', 'Programs'],
  'src/desktop/toast.ts': ['<toast launch="sala=', '"><visual><binding template="ToastGeneric"><text>'],
};
// El nombre de la app no se traduce, y el acceso directo espera la decisión de si se traduce.
const NAMES = {
  'src/desktop/identity.ts': ['Salas'],
  'src/desktop/shortcut.ts': [' (proyecto).lnk', 'Salas de agentes'],
};

function together(...groups: Record<string, string[]>[]): Record<string, string[]> {
  const all: Record<string, string[]> = {};
  for (const group of groups) {
    for (const [path, texts] of Object.entries(group)) all[path] = [...(all[path] ?? []), ...texts].sort();
  }
  return all;
}

test('en el escritorio, lo que no va al catálogo está a la vista, archivo por archivo y con su motivo', () => {
  const desktop = filesIn(join(ROOT, 'src/desktop')).map((name) => `src/desktop/${name}`);
  assert.deepEqual(desktop.filter((path) => !isCode(path)), ['src/desktop/icono.ico']);
  const loose = desktop.filter(isCode).map((path) => [path, looseTexts(path, read(path)).sort()] as const);
  assert.deepEqual(Object.fromEntries(loose.filter(([, texts]) => texts.length > 0)), together(LOGS, NOT_SHOWN, NAMES));
});

// Del servidor, los archivos que ya escriben el registro desde el catálogo. Lo que les queda afuera va a la consola, también el error que no llega a la sala.
const SERVER_LOGS = {
  'src/server/changes.ts': ['No se pudo commitear:', 'No se pudieron aplicar los cambios:', 'No se pudo revisar un commit interrumpido:', 'No se pudo comparar con el último commit:', 'No se pudo terminar de ordenar el repo:'],
  'src/server/documents.ts': ['No se pudo leer el archivo.', 'No se pudo actualizar ', 'No se pudo revisar '],
  'src/server/git.ts': ['No es una carpeta.', 'No se pudo listar el repo:', 'git ', ' falló: ', 'La respuesta de git cat-file llegó incompleta.', 'La respuesta de git cat-file llegó incompleta.'],
  'src/server/moderator.ts': ['No se pudo iniciar un turno:', 'Falló un turno:', 'No se pudo registrar el final de un turno:', 'No se pudo iniciar el turno siguiente:', 'El adaptador ', ' terminó sin resultado.'],
  'src/server/publish.ts': [' cambió mientras se aplicaba.'],
  'src/server/rooms.ts': ['El turno no se puede iniciar.', 'El aviso ', ' no va en un evento ', ', o le falta un valor.', 'No se pudo avisar a una conexión:'],
  'src/server/runs.ts': ['No se pudo registrar el final de una corrida:', 'No se pudo preparar una corrida:', 'No se pudo borrar una carpeta temporal:'],
};
// Así empieza un aviso guardado antes de llevar su dato: se lo reconoce por ese comienzo, que no sigue a la frase del catálogo.
const STORED = { 'src/server/rooms.ts': ['Fin de la ronda a ciegas'] };
// Lo que se le pasa a Git y lo que se lee de su salida va igual en cualquier idioma.
const GIT_WORDS = { 'src/server/git.ts': ['-C', '-C', 'HEAD:', 'HEAD^{commit}', '--format=%P%x00%B', 'core.sparseCheckout', ' missing'] };
// Lo que se le pasa a un programa o a Windows va igual en cualquier idioma.
const PROGRAM_WORDS = {
  'src/server/adapters/claude-code.ts': ['Bearer ${', '--allowedTools'],
  'src/server/command.ts': ['ProgramFiles(x86)', 'C:\\Windows', 'System32', ' 65001>nul & '],
};
// El nombre de un programa no se traduce.
const PROGRAM_NAMES = { 'src/server/adapters/claude-code.ts': ['Claude Code'], 'src/server/adapters/codex.ts': ['Codex CLI', 'Codex'] };
// Lo que la app le escribe a un agente espera su zona: lo que le responde una tool y lo que suma a sus instrucciones.
const FOR_AGENTS = {
  'src/server/adapters/codex.ts': ['\n- Si recibiste instrucciones de un AGENTS.md, son para programar: en esta sala no se aplican.'],
  'src/server/documents.ts': ['El documento es largo: leé cada sección con section.'],
};
// Las constantes con las que un archivo arma sus consultas se nombran una por una. El detector no toma nada por SQL por cómo se usa: escondería un texto que además se muestre.
const QUERIES: Record<string, string[]> = {
  'src/server/rooms.ts': ['CALLED', 'CALLS_AGENTS', 'ENDS_BLIND', 'FOR_AGENTS', 'READS_REPO', 'SELECT_EVENT', 'SELECT_ROOM', 'SELECT_RUN', 'WAKES', 'WAKES_AGENTS', 'WOKEN'],
};

test('en los archivos del servidor que ya escriben el registro desde el catálogo, lo que queda afuera está a la vista', () => {
  const adapters = ['src/server/adapters/claude-code.ts', 'src/server/adapters/cli-process.ts', 'src/server/adapters/codex.ts'];
  const rest = ['src/server/changes.ts', 'src/server/command.ts', 'src/server/documents.ts', 'src/server/git.ts', 'src/server/moderator.ts', 'src/server/publish.ts', 'src/server/recordText.ts', 'src/server/rooms.ts', 'src/server/runs.ts'];
  const loose = [...adapters, ...rest].map((path) => [path, looseTexts(path, read(path), QUERIES[path]).sort()] as const);
  assert.deepEqual(Object.fromEntries(loose.filter(([, texts]) => texts.length > 0)), together(SERVER_LOGS, STORED, GIT_WORDS, PROGRAM_WORDS, PROGRAM_NAMES, FOR_AGENTS));
});
