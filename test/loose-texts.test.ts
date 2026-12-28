import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseSync } from 'vite';

const TECHNICAL = /^(on[A-Z].*|className|key|type|role|id|titleId|describedBy|htmlFor|name|kind|href|src|rel|target|state|popover|selector|d|fill|stroke|loading|data-.*|aria-(hidden|live|haspopup|controls|describedby|labelledby|current|expanded|selected|pressed|checked|modal|autocomplete))$/;
const LETTER = /\p{L}/u;
const DIRECTION = /^(ltr|rtl|auto)$/;
// Lo que reciben es un selector o una consulta de CSS. Un método, solo si se lo llama por su nombre.
const CSS_METHOD = /^(querySelector(All)?|closest|matches|matchMedia)$/;
const CSS_FUNCTION = /^(matchMedia|useMedia)$/;

function looksWritten(text: string): boolean {
  if (!LETTER.test(text)) return false;
  if (/\s/.test(text)) return true;
  if (/^[a-z0-9_.:/#@%+*=,;()[\]<>|&!?'"`~^$\\-]+$/.test(text)) return false;
  if (/^[A-Za-z][A-Za-z0-9]*([A-Z][a-z0-9]+)+$/.test(text) || /^[A-Z0-9_]+$/.test(text)) return false;
  return true;
}

// Una ayuda, no una garantía: fuera del JSX no ve una palabra suelta en minúscula y sin tilde, ni una palabra sola que se compara.
function looseTexts(path: string, source: string): string[] {
  const { program, errors } = parseSync(path, source);
  assert.deepEqual(errors, [], path);
  const found: string[] = [];
  const visit = (node: any, attribute: string | null, shown: boolean, compared: boolean): void => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'ImportDeclaration' || (node.type.startsWith('TS') && !['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(node.type))) return;
    if (node.type === 'JSXText' && LETTER.test(node.value)) found.push(node.value.trim());
    const text = node.type === 'Literal' ? node.value : node.type === 'TemplateElement' ? node.value.cooked : null;
    if (typeof text === 'string' && LETTER.test(text) && !(attribute && TECHNICAL.test(attribute)) && !(attribute === 'dir' && DIRECTION.test(text))) {
      const comparedWord = compared && !/\s/.test(text);
      if (shown || attribute ? !compared : looksWritten(text) && !comparedWord) found.push(text);
    }
    const apart = ['JSXElement', 'CallExpression', 'ArrowFunctionExpression', 'FunctionExpression'].includes(node.type);
    const callee = node.type === 'CallExpression' ? node.callee : null;
    const takesCss = callee?.type === 'MemberExpression' ? !callee.computed && CSS_METHOD.test(callee.property.name) : CSS_FUNCTION.test(callee?.name ?? '');
    const inAttribute = node.type === 'JSXAttribute' ? String(node.name.name) : takesCss ? 'selector' : apart ? null : attribute;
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
});

// Los archivos que ya pasaron al catálogo. Cada zona suma los suyos.
const MOVED = [
  'src/web/statusText.ts',
  'src/web/StatusLine.tsx',
  'src/web/api.ts',
  'src/web/problems.ts',
  'src/web/useAction.ts',
  'src/web/useProblem.ts',
  'src/web/Composer.tsx',
  'src/web/Completions.tsx',
  'src/web/audience.ts',
  'src/web/RoomList.tsx',
  'src/web/RoomRow.tsx',
  'src/web/NameForm.tsx',
  'src/web/inbox.ts',
  'src/web/unread.ts',
  'src/web/GoToRoom.tsx',
  'src/web/goToRoom.ts',
  'src/web/yourTurn.ts',
  'src/web/YourTurnBar.tsx',
  'src/web/UpdateNotice.tsx',
  'src/web/AgentSetup.tsx',
  'src/web/CopyButton.tsx',
  'src/web/Frame.tsx',
  'src/web/RoomHeader.tsx',
  'src/web/RoomPanel.tsx',
  'src/web/shortcuts.ts',
  'src/web/Agents.tsx',
  'src/web/agentState.ts',
  'src/web/presence.ts',
  'src/web/days.ts',
  'src/web/MessageBody.tsx',
  'src/web/notices.ts',
  'src/web/folds.ts',
  'src/web/metasala.ts',
  'src/web/RoomSearch.tsx',
  'src/web/search.ts',
  'src/web/MetasalaBox.tsx',
  'src/web/RaiseActions.tsx',
  'src/web/MetasalaDialog.tsx',
  'src/web/AddAgent.tsx',
  'src/web/ConnectChat.tsx',
  'src/web/InvitationState.tsx',
  'src/web/invitation.ts',
  'src/web/ProgramConnections.tsx',
  'src/web/DocumentTab.tsx',
  'src/web/DocumentReader.tsx',
  'src/web/DocumentEditor.tsx',
  'src/web/DocumentHistory.tsx',
  'src/web/Markdown.tsx',
  'src/web/Diff.tsx',
  'src/web/ChangesTab.tsx',
  'src/web/Review.tsx',
  'src/web/ReviewFile.tsx',
  'src/web/ReviewFoot.tsx',
  'src/web/review.ts',
  'src/web/PendingTab.tsx',
  'src/web/RunRequest.tsx',
  'src/web/LastRun.tsx',
  'src/web/RoomSettings.tsx',
  'src/web/Repo.tsx',
  'src/web/Alerts.tsx',
];
// Lo que la app escribe por la persona espera la decisión de si sigue al idioma de la pantalla: el nombre que se le propone a la primera sala, el saludo al primer agente, los roles de ejemplo y lo que se le pide a quien recién entró.
const WRITTEN_FOR_YOU = {
  'src/web/Welcome.tsx': ['Primera sala'],
  'src/web/App.tsx': [' presentate y contame qué podés hacer en esta sala.'],
  'src/web/Chat.tsx': [', retomá mi último mensaje.'],
  'src/web/AgentRole.tsx': [
    'Proponé soluciones concretas, con sus ventajas y riesgos. La decisión final es de la persona.',
    'Revisá lo que proponen los demás: buscá errores, supuestos falsos y casos que falten. Si algo está bien, decilo sin inventar objeciones.',
  ],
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
const read = (path: string) => readFileSync(join(import.meta.dirname, '..', path), 'utf8');

test('en los archivos que ya pasaron al catálogo no queda texto suelto', () => {
  assert.deepEqual(Object.fromEntries(MOVED.map((path) => [path, looseTexts(path, read(path))])), Object.fromEntries(MOVED.map((path) => [path, []])));
  for (const [path, texts] of Object.entries({ ...WRITTEN_FOR_YOU, ...COMMANDS })) assert.deepEqual(looseTexts(path, read(path)), texts, path);
});
