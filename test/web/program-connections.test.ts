import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { AdapterId } from '../../src/shared/adapters.ts';
import type { ProgramConnection } from '../../src/shared/connections.ts';
import { MCP_SERVER_NAME } from '../../src/shared/network.ts';
import type { Room } from '../../src/shared/types.ts';
import { comeBack, following, mount, outline, settled, web } from './mount.ts';

const { ProgramConnections } = await web<typeof import('../../src/web/ProgramConnections.tsx')>('ProgramConnections.tsx');
const { ExistingChat } = await web<typeof import('../../src/web/ConnectChat.tsx')>('ConnectChat.tsx');

type Answer = () => Response | Promise<Response>;
type Speak = ReturnType<typeof following>;
type Refused = Parameters<typeof refusal> extends [number, ...infer Call] ? Call : never;
type Lines = string[];
type Language = 'es' | 'en';

const target = { name: 'salas_prueba', url: 'http://127.0.0.1:4320/mcp' };
const NAME = { 'claude-code': 'Claude Code', codex: 'Codex' } as const;
const COMMAND = {
  'claude-code': {
    add: 'claude mcp add --scope user --transport http salas_prueba http://127.0.0.1:4320/mcp',
    remove: 'claude mcp remove --scope user salas_prueba',
    get: 'claude mcp get salas_prueba',
  },
  codex: { add: 'codex mcp add salas_prueba --url http://127.0.0.1:4320/mcp', remove: 'codex mcp remove salas_prueba', get: 'codex mcp get salas_prueba' },
};
const READ = { 'claude-code': 'GET /api/connections/claude-code', codex: 'GET /api/connections/codex' };
const change = (adapter: AdapterId, action: string, seen?: string) =>
  `POST /api/connections/${adapter} ${JSON.stringify(seen ? { action, seen } : { action })}`;

const es = {
  card: (program: string) => `Conexión de ${program}`,
  connecting: 'Conectando…',
  updating: 'Actualizando la conexión…',
  removing: 'Quitando la conexión…',
  checking: 'Comprobando…',
  queryFailed: (program: string) => `No pude consultar la conexión de ${program}.`,
  missingProgram: (program: string) => `Falta instalar ${program} en esta PC.`,
  absent: (program: string) => `Falta conectar ${program} a Salas. Se hace una sola vez.`,
  connected: (program: string) => `✓ ${program} quedó conectado. Pegá la invitación en tu chat. Si todavía no ve a Salas, abrí uno nuevo y pegala ahí.`,
  updated: (program: string, where = '¿Dónde la vas a pegar?') => `✓ ${program} quedó actualizado. Elegilo en «${where}» y pegá la invitación en un chat nuevo.`,
  configured: (program: string) => `✓ ${program} está configurado para usar Salas.`,
  different: (program: string) => `${program} ya tiene una conexión llamada "salas_prueba", pero es distinta.`,
  unreadable: (program: string) => `No pude revisar la configuración de ${program}.`,
  slow: (program: string) =>
    `Está tardando más de lo normal. Puede que ${program} no responda. Podés seguir usando Salas; si no termina en unos minutos, cerrala y volvé a abrirla.`,
  connectFailed: (reason: string) => `No se pudo conectar: ${reason}`,
  retry: 'Volver a intentar',
  recheck: 'Ya lo hice, comprobar',
  connect: (program: string) => `Conectar ${program}`,
  connectHelp: (program: string) => `Agrega a Salas en la configuración de ${program} de tu usuario. Vale para todos tus proyectos.`,
  details: 'Ver detalles',
  address: ['"Dirección: "', 'span.mono "http://127.0.0.1:4320/mcp"'],
  manual: 'Para conectarlo a mano, con la espera corta',
  same: 'Hace lo mismo que este comando',
  undo: 'Para deshacerlo',
  get: 'Ver la conexión',
  add: 'Agregar la conexión',
  removePrevious: '1. Quitar la anterior',
  addOurs: '2. Agregar la de Salas',
  copy: 'Copiar',
  copyTitle: (label: string) => `Copiar: ${label}`,
  copied: 'Copiado',
  notCopied: 'No se pudo copiar',
  claudeBackup: 'Claude Code guarda una copia de su configuración cada vez que se cambia.',
  otherConfig: 'Si tu chat no ve a Salas, puede que ese proyecto use otra configuración.',
  updateHelp:
    'Si tu chat gasta uso mientras escucha, como en las versiones viejas de Claude Code, actualizá la conexión: va a esperar de a 4 minutos, en lugar de 50 segundos. Vale para los chats que abras después.',
  update: 'Actualizar conexión',
  remove: 'Quitar la conexión',
  seeDifference: 'Ver diferencia',
  byHand: 'Cómo revisarla a mano',
  byHandFirst: 'Abrí PowerShell y mirá primero si ya hay una conexión con ese nombre:',
  addIfMissing: 'Si no existe, este comando la agrega.',
  addOrReplace: 'Si no existe, este comando la agrega. Si existe, la reemplaza sin avisar y la anterior se pierde.',
  commandsOnly: 'Para conectar con un botón, usá la app de Salas en Windows. Desde acá podés copiar el comando.',
  codexReplaces: 'Si Codex ya tiene una conexión llamada "salas_prueba", este comando la reemplaza sin avisar.',
  removeTitle: (program: string) => `¿Quitar la conexión de ${program}?`,
  removeText: (program: string) =>
    `Los chats nuevos de ${program} no van a ver a Salas. Los que ya entraron a una sala no salen de ella. Los agentes que maneja Salas siguen funcionando.`,
  cancel: 'Cancelar',
  conflictTitle: 'Ya hay otra conexión llamada "salas_prueba"',
  yours: 'La que tenés',
  ours: 'La de Salas',
  lostIfReplaced: 'Si la reemplazás, la conexión anterior se borra y Salas no guarda una copia.',
  lostIfRemoved: 'Si la quitás, la conexión anterior se borra y Salas no guarda una copia.',
  replace: 'Reemplazar',
  keep: 'Dejar como está',
  conflictByHand: 'Salas no la reemplaza. Para hacerlo a mano, corré estos dos comandos en PowerShell, en este orden:',
  otherServer: ['Servidor: https://otro.example'],
  otherFields: [
    'Servidor: http://127.0.0.1:4320',
    'La dirección es la misma, pero tiene otros datos.',
    'También tiene: transport.http_headers, enabled y 2 campos que Salas no conoce.',
  ],
  where: ['¿Dónde la vas a pegar?', '=En otro programa'],
};

const en: typeof es = {
  card: (program) => `${program} connection`,
  connecting: 'Connecting…',
  updating: 'Updating the connection…',
  removing: 'Removing the connection…',
  checking: 'Checking…',
  queryFailed: (program) => `Salas couldn't check ${program}'s connection.`,
  missingProgram: (program) => `${program} isn't installed on this PC.`,
  absent: (program) => `${program} still needs to be connected to Salas. You only need to do it once.`,
  connected: (program) => `✓ ${program} is now connected. Paste the invitation into your chat. If it still can't see Salas, open a new one and paste it there.`,
  updated: (program, where = 'Where will you paste it?') => `✓ ${program}'s connection is now updated. Choose it under “${where}” and paste the invitation into a new chat.`,
  configured: (program) => `✓ ${program} is set up to use Salas.`,
  different: (program) => `${program} already has a connection named "salas_prueba", but it is a different one.`,
  unreadable: (program) => `Salas couldn't check ${program}'s configuration.`,
  slow: (program) =>
    `This is taking longer than usual. ${program} may not be responding. You can keep using Salas; if it doesn't finish in a few minutes, close Salas and open it again.`,
  connectFailed: (reason) => `Couldn't connect: ${reason}`,
  retry: 'Try again',
  recheck: "I've done it, check again",
  connect: (program) => `Connect ${program}`,
  connectHelp: (program) => `Adds Salas to your user-level configuration for ${program}. It applies to all your projects.`,
  details: 'See details',
  address: ['"Address: "', 'span.mono "http://127.0.0.1:4320/mcp"'],
  manual: 'To connect it by hand, with the short wait',
  same: 'It does the same as this command',
  undo: 'To undo it',
  get: 'See the connection',
  add: 'Add the connection',
  removePrevious: '1. Remove the previous one',
  addOurs: '2. Add the Salas connection',
  copy: 'Copy',
  copyTitle: (label) => `Copy: ${label}`,
  copied: 'Copied',
  notCopied: "Couldn't copy",
  claudeBackup: 'Claude Code keeps a copy of its configuration every time it changes.',
  otherConfig: "If your chat can't see Salas, that project may be using a different configuration.",
  updateHelp:
    'If your chat counts toward your usage while it listens, as with older versions of Claude Code, update the connection: it will wait 4 minutes at a time, instead of 50 seconds. This applies to the chats you open afterward.',
  update: 'Update connection',
  remove: 'Remove the connection',
  seeDifference: 'See difference',
  byHand: 'How to check it by hand',
  byHandFirst: "Open PowerShell and first check whether there's already a connection with that name:",
  addIfMissing: "If it doesn't exist, this command adds it.",
  addOrReplace: "If it doesn't exist, this command adds it. If it does, the command replaces it without warning and the previous one is lost.",
  commandsOnly: 'To connect with a button, use the Salas app on Windows. From here you can copy the command.',
  codexReplaces: 'If Codex already has a connection named "salas_prueba", this command replaces it without warning.',
  removeTitle: (program) => `Remove ${program}'s connection?`,
  removeText: (program) => `New ${program} chats won't see Salas. The ones that already joined a room stay in it. The agents that Salas runs keep working.`,
  cancel: 'Cancel',
  conflictTitle: 'There is already another connection named "salas_prueba"',
  yours: 'Your current connection',
  ours: 'The Salas connection',
  lostIfReplaced: "If you replace it, the previous connection is deleted and Salas doesn't keep a copy.",
  lostIfRemoved: "If you remove it, the previous connection is deleted and Salas doesn't keep a copy.",
  replace: 'Replace',
  keep: 'Leave it as it is',
  conflictByHand: "Salas doesn't replace it. To do it by hand, run these two commands in PowerShell, in this order:",
  otherServer: ['Server: https://otro.example'],
  otherFields: [
    'Server: http://127.0.0.1:4320',
    'The address is the same, but it has other settings.',
    "It also has: transport.http_headers, enabled, and 2 fields that Salas doesn't recognize.",
  ],
  where: ['Where will you paste it?', '=In another program'],
};

type Said = typeof es;
const SAID: Record<Language, Said> = { es, en };

const OTHER_SERVER: ProgramConnection = { state: 'different', difference: 'server', address: 'https://otro.example', fields: [], unknownFields: 0, seen: 'b'.repeat(64) };
const OTHER_FIELDS: ProgramConnection = {
  state: 'different',
  difference: 'fields',
  address: 'http://127.0.0.1:4320',
  fields: ['transport.http_headers', 'enabled'],
  unknownFields: 2,
  seen: 'a'.repeat(64),
};

const answer = (status: number, body: unknown = null): Answer => () => Response.json(body, { status });
const coded = (status: number, ...call: Refused): Answer => answer(status, refusal(status, ...call).problem);
const unanswered: Answer = () => Promise.reject(new TypeError('Failed to fetch'));

function held() {
  let release!: (answer: Answer) => void;
  const waiting = new Promise<Answer>((resolve) => (release = resolve));
  return { answer: (async () => (await waiting)()) as Answer, release };
}

function network(t: TestContext, now: Partial<Record<AdapterId, ProgramConnection>> = {}) {
  const net = {
    sent: [] as string[],
    now: { 'claude-code': { state: 'absent' }, codex: { state: 'absent' }, ...now } as Record<AdapterId, ProgramConnection>,
    reads: [] as Answer[],
    changes: [] as Answer[],
  };
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    net.sent.push(body === undefined ? `${method} ${url}` : `${method} ${url} ${body}`);
    const queued = (method === 'GET' ? net.reads : net.changes).shift();
    return queued ? queued() : Response.json(net.now[url.split('/').at(-1) as AdapterId]);
  });
  return net;
}

function cards(t: TestContext, canConnect = true) {
  const states: string[] = [];
  const onState = (adapter: AdapterId, state: ProgramConnection | null) => void states.push(`${adapter}=${state?.state ?? 'nada'}`);
  return { states, mounted: mount(t, createElement(ProgramConnections, { target, canConnect, onState })) };
}

// Como lo haría una persona: el control toma el foco antes de activarse.
const click = async (control: Element) => {
  await act(async () => {
    (control as HTMLElement).focus();
    (control as HTMLElement).click();
  });
  await settled();
};

const focused = (control: Element | null | undefined) => document.activeElement === control;
const buttonOf = (root: Element, text: string) => [...root.querySelectorAll('button')].find((each) => each.textContent === text)!;
const open = (card: Element) => click(card.querySelector('summary')!);

async function said<T>(speak: Speak, read: () => T, expected: (said: Said) => T) {
  assert.deepEqual(read(), expected(es));
  await speak('en');
  assert.deepEqual(read(), expected(en));
  await speak('es');
  assert.deepEqual(read(), expected(es));
}

const within = (head: string, ...below: (string | Lines)[]): Lines => [head, ...below.flat().map((line) => `  ${line}`)];
const button = (kind: string, text: string, first = false) => `button.${kind}[type="button"]${first ? '[data-initial-focus="true"]' : ''} "${text}"`;
const row = (...buttons: string[]) => within('div.row', ...buttons);
const command = (P: Said, label: string, text: string, copy = P.copy) =>
  within('div.setup-command', `span "${label}"`, `code.command-text "${text}"`, within(`button.small[title="${P.copyTitle(label)}"]`, `span[aria-live="polite"] "${copy}"`));
const card = (P: Said, adapter: AdapterId, mark: 'joined' | 'plain', status: string, ...below: (string | Lines)[]) =>
  within(
    `section.program-connection[tabindex="-1"][aria-label="${P.card(NAME[adapter])}"]`,
    `p.invitation-state${mark === 'joined' ? '.joined' : ''}[role="status"] "${status}"`,
    ...below,
  );
const alert = (text: string) => `p.error[role="alert"] "${text}"`;
const slow = (P: Said, adapter: AdapterId) => `p.muted[role="status"] "${P.slow(NAME[adapter])}"`;

const absent = (P: Said, adapter: AdapterId): Lines[] => [
  row(button('secondary', P.connect(NAME[adapter]))),
  [`p.muted "${P.connectHelp(NAME[adapter])}"`],
  within(
    'details',
    `summary "${P.details}"`,
    within('p.muted', P.address),
    command(P, adapter === 'claude-code' ? P.manual : P.same, COMMAND[adapter].add),
    command(P, P.undo, COMMAND[adapter].remove),
    adapter === 'claude-code' ? [`p.muted "${P.claudeBackup}"`] : [],
  ),
];
const connected = (P: Said, outdated: boolean, opened = false) =>
  within(
    opened ? 'details[open=""]' : 'details',
    `summary "${P.details}"`,
    `p.muted "${P.otherConfig}"`,
    outdated ? [`p.muted "${P.updateHelp}"`, ...row(button('small', P.update))] : [],
    row(button('small', P.remove)),
  );
const unreadable = (P: Said, adapter: AdapterId): Lines[] => [
  row(button('small', P.retry)),
  within(
    'details',
    `summary "${P.byHand}"`,
    `p.muted "${P.byHandFirst}"`,
    command(P, P.get, COMMAND[adapter].get),
    `p.muted "${adapter === 'codex' ? P.addOrReplace : P.addIfMissing}"`,
    command(P, P.add, COMMAND[adapter].add),
  ),
];

function settledCard(P: Said, adapter: AdapterId, { state }: ProgramConnection, ...before: string[]): Lines {
  const program = NAME[adapter];
  if (state === 'missing-program') return card(P, adapter, 'plain', P.missingProgram(program), ...before, row(button('small', P.recheck)));
  if (state === 'absent') return card(P, adapter, 'plain', P.absent(program), ...before, ...absent(P, adapter));
  if (state === 'different') return card(P, adapter, 'plain', P.different(program), ...before, row(button('small', P.seeDifference)));
  if (state === 'unreadable') return card(P, adapter, 'plain', P.unreadable(program), ...before, ...unreadable(P, adapter));
  return card(P, adapter, 'joined', P.configured(program), ...before, connected(P, state === 'outdated'));
}

const removeDialog = (P: Said, adapter: AdapterId) =>
  within(
    'dialog.dialog[aria-labelledby="connection-remove-title"][aria-describedby="connection-remove-text"][open=""]',
    within(
      'div.dialog-form',
      `h2[id="connection-remove-title"] "${P.removeTitle(NAME[adapter])}"`,
      `p[id="connection-remove-text"] "${P.removeText(NAME[adapter])}"`,
      row(button('primary', P.remove), button('secondary', P.cancel, true)),
    ),
  );
const conflictDialog = (P: Said, adapter: AdapterId, lines: string[]) =>
  within(
    'dialog.dialog[aria-labelledby="connection-conflict-title"][aria-describedby="connection-conflict-text"][open=""]',
    within(
      'div.dialog-form',
      `h2[id="connection-conflict-title"] "${P.conflictTitle}"`,
      within(
        'div[id="connection-conflict-text"]',
        `h3 "${P.yours}"`,
        lines.map((line) => `p "${line}"`),
        `h3 "${P.ours}"`,
        'p.mono "http://127.0.0.1:4320/mcp"',
        `p.muted "${adapter === 'codex' ? P.lostIfReplaced : P.lostIfRemoved}"`,
      ),
      adapter === 'codex'
        ? row(button('primary', P.replace), button('secondary', P.keep, true))
        : [
            `p "${P.conflictByHand}"`,
            ...command(P, P.removePrevious, COMMAND[adapter].remove),
            ...command(P, P.addOurs, COMMAND[adapter].add),
            ...row(button('secondary', P.recheck), button('secondary', P.keep, true)),
          ],
    ),
  );

test('sin la app muestra el comando de cada programa sin consultar nada, en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const net = network(t);
  const { states, mounted } = cards(t, false);
  const { container } = await mounted;
  await settled();

  await said(speak, () => [...container.children].flatMap(outline), (P) => [
    `p.muted "${P.commandsOnly}"`,
    ...within('div', command(P, 'Claude Code', COMMAND['claude-code'].add)),
    ...within('div', `p.muted "${P.codexReplaces}"`, command(P, 'Codex', COMMAND.codex.add)),
  ]);
  assert.deepEqual([net.sent, states], [[], []]);
});

test('cada estado de la conexión muestra su tarjeta en el idioma de la pantalla, con lo que deja hacer', async (t) => {
  const speak = following(t);
  const net = network(t);
  const shown: { look: () => Lines[]; expected: (said: Said) => Lines[] }[] = [];
  const told: string[] = [];
  const each: ProgramConnection[] = [{ state: 'absent' }, { state: 'missing-program' }, { state: 'same' }, { state: 'outdated' }, { state: 'unreadable' }, OTHER_SERVER];
  for (const [index, claude] of each.entries()) {
    const codex = each[(index + 1) % each.length]!;
    net.now = { 'claude-code': claude, codex };
    const { states, mounted } = cards(t);
    const { container } = await mounted;
    await settled();
    shown.push({ look: () => [...container.children].map(outline), expected: (P) => [settledCard(P, 'claude-code', claude), settledCard(P, 'codex', codex)] });
    told.push(...states);
  }

  await said(
    speak,
    () => shown.map(({ look }) => look()),
    (P) => shown.map(({ expected }) => expected(P)),
  );
  assert.deepEqual(net.sent, each.flatMap(() => [READ['claude-code'], READ.codex]));
  assert.deepEqual(
    told,
    each.flatMap(({ state }, index) => [`claude-code=${state}`, `codex=${each[(index + 1) % each.length]!.state}`]),
  );
});

test('mientras consulta dice que está comprobando; si no pudo, lo dice y deja volver a intentar, sin frenar a la otra tarjeta', async (t) => {
  const speak = following(t);
  const net = network(t, { codex: { state: 'same' } });
  const first = held();
  net.reads.push(first.answer);
  const { states, mounted } = cards(t);
  const { container } = await mounted;
  await settled();
  const [claude, codex] = [...container.children] as [Element, Element];
  const look = () => [outline(claude), outline(codex)];
  const other = (P: Said) => settledCard(P, 'codex', { state: 'same' });
  const failed = (P: Said) => [card(P, 'claude-code', 'plain', P.queryFailed('Claude Code'), row(button('small', P.retry))), other(P)];
  const checkingAgain = (P: Said) => [card(P, 'claude-code', 'plain', P.checking, row(button('small', P.retry))), other(P)];

  await said(speak, look, (P) => [card(P, 'claude-code', 'plain', P.checking), other(P)]);
  first.release(answer(500, refusal(500, 'internal').problem));
  await settled();
  await said(speak, look, failed);

  const second = held();
  net.reads.push(second.answer);
  await click(buttonOf(claude, es.retry));
  await said(speak, look, checkingAgain);
  second.release(unanswered);
  await settled();
  await said(speak, look, failed);

  net.now['claude-code'] = { state: 'unreadable' };
  await click(buttonOf(claude, es.retry));
  await said(speak, look, (P) => [settledCard(P, 'claude-code', { state: 'unreadable' }), other(P)]);

  const third = held();
  net.reads.push(third.answer);
  await click(buttonOf(claude, es.retry));
  await said(speak, look, (P) => [card(P, 'claude-code', 'plain', P.checking, ...unreadable(P, 'claude-code')), other(P)]);
  third.release(answer(200, { state: 'same' }));
  await settled();
  await said(speak, look, (P) => [settledCard(P, 'claude-code', { state: 'same' }), other(P)]);

  assert.deepEqual(net.sent, [READ['claude-code'], READ.codex, READ['claude-code'], READ['claude-code'], READ['claude-code']]);
  assert.deepEqual(states, ['codex=same', 'claude-code=nada', 'claude-code=nada', 'claude-code=unreadable', 'claude-code=same']);
});

test('al volver a la ventana se consulta de nuevo lo que no estaba conectado, salvo mientras se consulta, se cambia o se mira la diferencia', async (t) => {
  const net = network(t, { 'claude-code': { state: 'same' }, codex: OTHER_FIELDS });
  const { container } = await cards(t).mounted;
  await settled();
  const [claude, codex] = [...container.children] as [Element, Element];
  const asked = async (...expected: string[]) => {
    net.sent.length = 0;
    await comeBack();
    assert.deepEqual(net.sent, expected);
  };
  await asked(READ.codex);

  await click(buttonOf(codex, es.seeDifference));
  await asked();
  await click(buttonOf(codex.querySelector('dialog')!, es.keep));
  net.now.codex = { state: 'absent' };
  await asked(READ.codex);
  assert.deepEqual(outline(codex), settledCard(es, 'codex', { state: 'absent' }));

  const changing = held();
  net.changes.push(changing.answer);
  await click(buttonOf(codex, es.connect('Codex')));
  await asked();
  const checking = held();
  net.reads.push(checking.answer);
  changing.release(answer(200, { state: 'absent' }));
  await settled();
  await asked();
  net.now.codex = { state: 'same' };
  checking.release(answer(200, { state: 'absent' }));
  await settled();
  await asked(READ.codex);
  await asked();
  assert.deepEqual([outline(claude), outline(codex)], [settledCard(es, 'claude-code', { state: 'same' }), settledCard(es, 'codex', { state: 'same' })]);
});

test('conectar muestra el avance, pide una sola vez, le avisa al chat que la conexión está cambiando y deja el foco en la tarjeta', async (t) => {
  const speak = following(t);
  const net = network(t);
  const { states, mounted } = cards(t);
  const { container } = await mounted;
  await settled();
  const codex = container.children[1]!;
  const look = () => outline(codex);
  const sending = held();
  const reading = held();
  net.changes.push(sending.answer);
  net.reads.push(reading.answer);

  const connect = buttonOf(codex, es.connect('Codex'));
  await act(async () => {
    connect.focus();
    connect.click();
    connect.click();
  });
  await settled();
  await said(speak, look, (P) => card(P, 'codex', 'plain', P.connecting));
  assert.deepEqual(states, ['claude-code=absent', 'codex=absent', 'codex=nada']);
  assert.ok(focused(document.body));

  sending.release(answer(200, { state: 'same' }));
  await settled();
  await said(speak, look, (P) => card(P, 'codex', 'plain', P.connecting));
  assert.deepEqual(net.sent, [READ['claude-code'], READ.codex, change('codex', 'connect'), READ.codex]);

  reading.release(answer(200, { state: 'same' }));
  await settled();
  await said(speak, look, (P) => card(P, 'codex', 'joined', P.connected('Codex'), connected(P, false)));
  assert.ok(focused(codex));
  assert.deepEqual(outline(container.children[0]!), settledCard(es, 'claude-code', { state: 'absent' }));
  assert.deepEqual(states, ['claude-code=absent', 'codex=absent', 'codex=nada', 'codex=same']);
  assert.equal(net.sent.length, 4);
});

test('lo que responde el pedido de conectar no alcanza: decide la consulta que sigue, y solo dice que quedó conectado si el pedido lo confirmó', async (t) => {
  const speak = following(t);
  const net = network(t);
  const { container } = await cards(t).mounted;
  await settled();
  const [claude, codex] = [...container.children] as [Element, Element];

  net.changes.push(answer(200, { state: 'outdated' }));
  net.now['claude-code'] = { state: 'same' };
  await click(buttonOf(claude, es.connect('Claude Code')));
  await said(speak, () => outline(claude), (P) => settledCard(P, 'claude-code', { state: 'same' }));

  net.changes.push(answer(200, { state: 'same' }));
  net.now.codex = { state: 'outdated' };
  await click(buttonOf(codex, es.connect('Codex')));
  await said(speak, () => outline(codex), (P) => card(P, 'codex', 'joined', P.connected('Codex'), connected(P, true)));

  net.changes.push(answer(200, { state: 'same' }));
  net.now.codex = { state: 'absent' };
  await open(codex);
  await click(buttonOf(codex, es.update));
  await said(speak, () => outline(codex), (P) => settledCard(P, 'codex', { state: 'absent' }));
  assert.deepEqual(net.sent.slice(2), [change('claude-code', 'connect'), READ['claude-code'], change('codex', 'connect'), READ.codex, change('codex', 'update'), READ.codex]);
});

test('si conectar falla dice por qué en el idioma de la pantalla, recién cuando terminó la consulta, y la tarjeta queda como esa consulta la deja', async (t) => {
  const speak = following(t);
  const net = network(t);
  const { container } = await cards(t).mounted;
  await settled();
  const codex = container.children[1]!;
  const look = () => outline(codex);
  const failures: [Answer, string, string][] = [
    [coded(409, 'connection_not_applied', { program: 'Codex' }), 'Codex no aplicó el cambio.', "Codex didn't apply the change."],
    [coded(409, 'connection_program_missing', { program: 'Codex' }), 'Falta instalar Codex en esta PC.', "Codex isn't installed on this PC."],
    [
      coded(409, 'connection_unreadable', { program: 'Codex' }),
      'No pude revisar la configuración de Codex. No se cambió nada.',
      "Salas couldn't check Codex's configuration. Nothing was changed.",
    ],
    [coded(409, 'connection_closing'), 'Salas se está cerrando. No se cambió nada.', 'Salas is closing. Nothing was changed.'],
    [coded(403, 'connections_app_only'), 'Para conectar con un botón, usá la app de Salas.', 'To connect with a button, use the Salas app.'],
    [coded(500, 'internal'), 'Error interno del servidor.', 'Internal server error.'],
    [answer(409, { message: 'Un motivo que llegó sin código.' }), 'Un motivo que llegó sin código.', 'Un motivo que llegó sin código.'],
    [answer(409, { message: 'Otra versión de Salas.', code: 'no_existe', values: {} }), 'Otra versión de Salas.', 'Otra versión de Salas.'],
    [answer(502), 'El servidor respondió 502.', 'The server responded with 502.'],
    [unanswered, 'No hubo respuesta de Salas. Revisá si se hizo antes de repetirlo.', "Salas didn't respond. Check whether it went through before trying again."],
  ];

  for (const [refused, spanish, english] of failures) {
    const reading = held();
    net.changes.push(refused);
    net.reads.push(reading.answer);
    await click(buttonOf(codex, es.connect('Codex')));
    assert.deepEqual(look(), card(es, 'codex', 'plain', es.connecting));
    reading.release(answer(200, { state: 'absent' }));
    await settled();
    assert.deepEqual(look(), settledCard(es, 'codex', { state: 'absent' }, alert(es.connectFailed(spanish))));
    await speak('en');
    assert.deepEqual(look(), settledCard(en, 'codex', { state: 'absent' }, alert(en.connectFailed(english))));
    await speak('es');
  }

  net.changes.push(coded(409, 'connection_not_applied', { program: 'Codex' }));
  net.now.codex = { state: 'unreadable' };
  await click(buttonOf(codex, es.connect('Codex')));
  await said(speak, look, (P) => settledCard(P, 'codex', { state: 'unreadable' }, alert(P.connectFailed(P === es ? 'Codex no aplicó el cambio.' : "Codex didn't apply the change."))));

  net.now.codex = { state: 'absent' };
  await click(buttonOf(codex, es.retry));
  assert.deepEqual(look(), settledCard(es, 'codex', { state: 'absent' }, alert(es.connectFailed('Codex no aplicó el cambio.'))));
  net.now.codex = { state: 'same' };
  await click(buttonOf(codex, es.connect('Codex')));
  assert.deepEqual(look(), card(es, 'codex', 'joined', es.connected('Codex'), connected(es, false)));
  assert.equal(net.sent.filter((call) => call === change('codex', 'connect')).length, failures.length + 2);

  net.changes.push(coded(409, 'connection_not_applied', { program: 'Codex' }));
  await open(codex);
  await click(buttonOf(codex, es.remove));
  await click(buttonOf(codex.querySelector('dialog')!, es.remove));
  await said(speak, look, (P) => settledCard(P, 'codex', { state: 'same' }, alert(P === es ? 'Codex no aplicó el cambio.' : "Codex didn't apply the change.")));
});

test('actualizar dice cómo terminó sin sacarle el foco a quien ya está en otra cosa, y si falla da el motivo solo', async (t) => {
  const speak = following(t);
  const net = network(t, { 'claude-code': { state: 'outdated' }, codex: { state: 'same' } });
  const { states, mounted } = cards(t);
  const { container } = await mounted;
  await settled();
  const [claude, codex] = [...container.children] as [Element, Element];
  const look = () => outline(claude);

  await open(claude);
  await said(speak, look, (P) => card(P, 'claude-code', 'joined', P.configured('Claude Code'), connected(P, true, true)));

  const failures: [Refused, string, string][] = [
    [['connection_lost', { program: 'Claude Code' }], 'Claude Code quedó sin la conexión a Salas. Tocá Conectar para agregarla.', 'Claude Code was left without its connection to Salas. Click Connect to add it.'],
    [
      ['connection_update_not_applied', { program: 'Claude Code' }],
      'Claude Code no aplicó el cambio. La conexión quedó como estaba.',
      "Claude Code didn't apply the change. The connection is as it was.",
    ],
    [
      ['connection_changed_untouched', { program: 'Claude Code' }],
      'La conexión de Claude Code cambió mientras mirabas esto. No se cambió nada.',
      "Claude Code's connection changed while you were looking at this. Nothing was changed.",
    ],
    [
      ['connection_changed_midway', { program: 'Claude Code' }],
      'La conexión de Claude Code cambió en el medio. Salas no tocó la nueva: revisala.',
      "Claude Code's connection changed in the middle of the update. Salas didn't touch the new one: check it.",
    ],
    [
      ['connection_recheck_failed', { program: 'Claude Code' }],
      'No pude volver a revisar la configuración de Claude Code. Puede haber quedado sin la conexión a Salas.',
      "Salas couldn't check Claude Code's configuration again. It may have been left without its connection to Salas.",
    ],
  ];
  for (const [refused, spanish, english] of failures) {
    net.changes.push(coded(409, ...refused));
    if (!claude.querySelector('details')!.open) await open(claude);
    await click(buttonOf(claude, es.update));
    await said(speak, look, (P) => settledCard(P, 'claude-code', { state: 'outdated' }, alert(P === es ? spanish : english)));
  }

  const sending = held();
  net.changes.push(sending.answer);
  await open(claude);
  await click(buttonOf(claude, es.update));
  await said(speak, look, (P) => card(P, 'claude-code', 'plain', P.updating));
  const elsewhere = codex.querySelector('summary')!;
  await act(async () => elsewhere.focus());
  net.now['claude-code'] = { state: 'same' };
  sending.release(answer(200, { state: 'same' }));
  await settled();
  await said(speak, look, (P) => card(P, 'claude-code', 'joined', P.updated('Claude Code'), connected(P, false)));
  assert.ok(focused(elsewhere));

  assert.deepEqual(net.sent.slice(2), [...failures, null].flatMap(() => [change('claude-code', 'update'), READ['claude-code']]));
  assert.deepEqual(states.slice(2), [...failures.flatMap(() => ['claude-code=nada', 'claude-code=outdated']), 'claude-code=nada', 'claude-code=same']);
});

test('quitar pide confirmación con el foco en cancelar, y recién al confirmar quita y dice cómo quedó', async (t) => {
  const speak = following(t);
  const net = network(t, { 'claude-code': { state: 'same' }, codex: { state: 'same' } });
  const { container } = await cards(t).mounted;
  await settled();
  const claude = container.children[0]!;
  const look = () => outline(claude);
  const dialog = () => claude.querySelector('dialog');
  const asking = (P: Said) => card(P, 'claude-code', 'joined', P.configured('Claude Code'), connected(P, false, true), removeDialog(P, 'claude-code'));

  await open(claude);
  await click(buttonOf(claude, es.remove));
  const asked = dialog()!;
  const cancel = buttonOf(asked, es.cancel);
  await said(speak, look, asking);
  assert.ok(dialog() === asked && asked.open && focused(cancel));
  assert.ok(document.getElementById(asked.getAttribute('aria-labelledby')!) === asked.querySelector('h2'));
  assert.ok(document.getElementById(asked.getAttribute('aria-describedby')!) === asked.querySelector('p'));

  await click(cancel);
  assert.deepEqual(look(), card(es, 'claude-code', 'joined', es.configured('Claude Code'), connected(es, false, true)));
  assert.ok(focused(buttonOf(claude, es.remove)));
  assert.equal(net.sent.length, 2);

  await click(buttonOf(claude, es.remove));
  await act(async () => dialog()!.dispatchEvent(new window.Event('close')));
  assert.equal(dialog(), null);
  assert.equal(net.sent.length, 2);

  for (const [refused, spanish, english] of [
    [['connection_not_ours', { program: 'Claude Code' }], 'La conexión de Claude Code no es la que escribe Salas. No se quitó nada.', "Claude Code's connection isn't the one Salas writes. Nothing was removed."],
    [['connection_not_applied', { program: 'Claude Code' }], 'Claude Code no aplicó el cambio.', "Claude Code didn't apply the change."],
  ] as [Refused, string, string][]) {
    net.changes.push(coded(409, ...refused));
    if (!claude.querySelector('details')!.open) await open(claude);
    await click(buttonOf(claude, es.remove));
    await click(buttonOf(dialog()!, es.remove));
    await said(speak, look, (P) => settledCard(P, 'claude-code', { state: 'same' }, alert(P === es ? spanish : english)));
  }

  const sending = held();
  net.changes.push(sending.answer);
  await open(claude);
  await click(buttonOf(claude, es.remove));
  await click(buttonOf(dialog()!, es.remove));
  await said(speak, look, (P) => card(P, 'claude-code', 'plain', P.removing));
  net.now['claude-code'] = { state: 'absent' };
  sending.release(answer(200, { state: 'absent' }));
  await settled();
  await said(speak, look, (P) => settledCard(P, 'claude-code', { state: 'absent' }));
  assert.ok(focused(claude));
  assert.deepEqual(net.sent.slice(2), [1, 2, 3].flatMap(() => [change('claude-code', 'remove'), READ['claude-code']]));
});

test('una conexión distinta se explica sin sus valores: Codex deja reemplazarla con la huella que se vio y Claude Code da los comandos', async (t) => {
  const speak = following(t);
  const net = network(t, { 'claude-code': OTHER_SERVER, codex: OTHER_FIELDS });
  const { container } = await cards(t).mounted;
  await settled();
  const [claude, codex] = [...container.children] as [Element, Element];
  const dialogIn = (root: Element) => root.querySelector('dialog');
  const seeing = (adapter: AdapterId) => (P: Said) =>
    card(P, adapter, 'plain', P.different(NAME[adapter]), row(button('small', P.seeDifference)), conflictDialog(P, adapter, adapter === 'codex' ? P.otherFields : P.otherServer));

  await click(buttonOf(codex, es.seeDifference));
  const shown = dialogIn(codex)!;
  await said(speak, () => outline(codex), seeing('codex'));
  assert.ok(dialogIn(codex) === shown && shown.open && focused(buttonOf(shown, es.keep)));
  assert.ok(document.getElementById(shown.getAttribute('aria-labelledby')!) === shown.querySelector('h2'));
  assert.ok(document.getElementById(shown.getAttribute('aria-describedby')!) === shown.querySelector('h2 + div'));
  await click(buttonOf(shown, es.keep));
  assert.deepEqual(outline(codex), settledCard(es, 'codex', OTHER_FIELDS));
  assert.ok(focused(buttonOf(codex, es.seeDifference)));
  assert.equal(net.sent.length, 2);

  await click(buttonOf(codex, es.seeDifference));
  await act(async () => dialogIn(codex)!.dispatchEvent(new window.Event('close')));
  assert.equal(dialogIn(codex), null);
  assert.equal(net.sent.length, 2);

  net.changes.push(coded(409, 'connection_changed'));
  await click(buttonOf(codex, es.seeDifference));
  await click(buttonOf(dialogIn(codex)!, es.replace));
  await said(speak, () => outline(codex), (P) =>
    settledCard(
      P,
      'codex',
      OTHER_FIELDS,
      alert(P.connectFailed(P === es ? 'La conexión cambió mientras mirabas esto. Revisala de nuevo.' : 'The connection changed while you were looking at this. Check it again.')),
    ),
  );

  net.now.codex = { state: 'same' };
  await click(buttonOf(codex, es.seeDifference));
  await click(buttonOf(dialogIn(codex)!, es.replace));
  await said(speak, () => outline(codex), (P) => card(P, 'codex', 'joined', P.connected('Codex'), connected(P, false)));
  assert.deepEqual(net.sent.slice(2), [change('codex', 'connect', 'a'.repeat(64)), READ.codex, change('codex', 'connect', 'a'.repeat(64)), READ.codex]);

  await click(buttonOf(claude, es.seeDifference));
  const byHand = dialogIn(claude)!;
  await said(speak, () => outline(claude), seeing('claude-code'));
  assert.ok(dialogIn(claude) === byHand && focused(buttonOf(byHand, es.keep)));
  await click(buttonOf(byHand, es.keep));
  assert.deepEqual(outline(claude), settledCard(es, 'claude-code', OTHER_SERVER));
  assert.equal(net.sent.length, 6);

  net.changes.push(coded(409, 'connection_other_same_name', { program: 'Claude Code' }));
  net.now['claude-code'] = { state: 'absent' };
  await click(buttonOf(claude, es.seeDifference));
  await click(buttonOf(dialogIn(claude)!, es.recheck));
  await said(speak, () => outline(claude), (P) => settledCard(P, 'claude-code', { state: 'absent' }));
  assert.deepEqual(net.sent.slice(6), [READ['claude-code']]);
});

test('avisa que está tardando recién a los 30 segundos, sin volver a contar por el idioma ni entre el pedido y su consulta', async (t) => {
  const speak = following(t);
  const net = network(t, { codex: { state: 'same' } });
  const first = held();
  net.reads.push(first.answer);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { container } = await cards(t).mounted;
  await settled();
  const [claude, codex] = [...container.children] as [Element, Element];
  const look = () => outline(claude);
  const pass = (ms: number) => act(async () => t.mock.timers.tick(ms));

  await pass(29_000);
  await speak('en');
  await speak('es');
  const removing = held();
  net.changes.push(removing.answer);
  await open(codex);
  await click(buttonOf(codex, es.remove));
  await click(buttonOf(codex.querySelector('dialog')!, es.remove));
  await pass(999);
  assert.deepEqual(look(), card(es, 'claude-code', 'plain', es.checking));
  await pass(1);
  await said(speak, look, (P) => card(P, 'claude-code', 'plain', P.checking, slow(P, 'claude-code')));
  assert.deepEqual(outline(codex), card(es, 'codex', 'plain', es.removing));
  net.now.codex = { state: 'absent' };
  removing.release(answer(200, { state: 'absent' }));
  await settled();
  assert.deepEqual(outline(codex), settledCard(es, 'codex', { state: 'absent' }));

  first.release(answer(200, { state: 'absent' }));
  await settled();
  assert.deepEqual(look(), settledCard(es, 'claude-code', { state: 'absent' }));
  await pass(60_000);
  assert.deepEqual(look(), settledCard(es, 'claude-code', { state: 'absent' }));

  const sending = held();
  const reading = held();
  net.changes.push(sending.answer);
  net.reads.push(reading.answer);
  await click(buttonOf(claude, es.connect('Claude Code')));
  await pass(20_000);
  sending.release(coded(409, 'connection_not_applied', { program: 'Claude Code' }));
  await settled();
  await pass(9_999);
  assert.deepEqual(look(), card(es, 'claude-code', 'plain', es.connecting));
  await pass(1);
  await said(speak, look, (P) => card(P, 'claude-code', 'plain', P.connecting, slow(P, 'claude-code')));

  reading.release(answer(200, { state: 'absent' }));
  await settled();
  assert.deepEqual(look(), settledCard(es, 'claude-code', { state: 'absent' }, alert(es.connectFailed('Claude Code no aplicó el cambio.'))));
  t.mock.timers.reset();
});

test('una respuesta vieja no pisa a la más nueva, y lo que llega después de cerrar no se le avisa al chat', async (t) => {
  const net = network(t, { 'claude-code': { state: 'missing-program' }, codex: { state: 'missing-program' } });
  const { states, mounted } = cards(t);
  const { container, unmount } = await mounted;
  await settled();
  const [claude, codex] = [...container.children] as [Element, Element];
  const older = held();
  const newer = held();
  net.reads.push(older.answer, newer.answer);

  await click(buttonOf(claude, es.recheck));
  assert.deepEqual(outline(claude), card(es, 'claude-code', 'plain', es.checking, row(button('small', es.recheck))));
  await click(buttonOf(claude, es.recheck));
  newer.release(answer(200, { state: 'absent' }));
  await settled();
  assert.deepEqual(outline(claude), settledCard(es, 'claude-code', { state: 'absent' }));
  older.release(answer(200, { state: 'same' }));
  await settled();
  assert.deepEqual(outline(claude), settledCard(es, 'claude-code', { state: 'absent' }));
  assert.deepEqual(states, ['claude-code=missing-program', 'codex=missing-program', 'claude-code=absent']);

  const late = held();
  net.reads.push(late.answer);
  await click(buttonOf(codex, es.recheck));
  await unmount();
  late.release(answer(200, { state: 'same' }));
  await settled();
  assert.deepEqual(states, ['claude-code=missing-program', 'codex=missing-program', 'claude-code=absent']);
  assert.equal(net.sent.length, 5);
});

test('cada comando se copia como se ve, y el botón avisa en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  network(t, { 'claude-code': { state: 'absent' }, codex: { state: 'unreadable' } });
  const copied: string[] = [];
  t.mock.method(navigator.clipboard, 'writeText', async (text: string) => {
    copied.push(text);
    if (text === COMMAND.codex.add) throw new Error('El navegador no dejó copiar.');
  });
  const { container } = await cards(t).mounted;
  await settled();
  const rows = [...container.querySelectorAll('.setup-command')];
  const shown = () => rows.map((each) => outline(each));
  const told = (P: Said, done: string, failed: string) => [
    command(P, P.manual, COMMAND['claude-code'].add, done),
    command(P, P.undo, COMMAND['claude-code'].remove, done),
    command(P, P.get, COMMAND.codex.get, done),
    command(P, P.add, COMMAND.codex.add, failed),
  ];

  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const each of rows) await act(async () => each.querySelector('button')!.click());
  assert.deepEqual(copied, rows.map((each) => each.querySelector('code')!.textContent));
  assert.deepEqual(copied, [COMMAND['claude-code'].add, COMMAND['claude-code'].remove, COMMAND.codex.get, COMMAND.codex.add]);
  await said(speak, shown, (P) => told(P, P.copied, P.notCopied));
  await act(async () => t.mock.timers.tick(1999));
  assert.deepEqual(shown(), told(es, es.copied, es.notCopied));
  await act(async () => t.mock.timers.tick(1));
  await said(speak, shown, (P) => told(P, P.copy, P.copy));
  t.mock.timers.reset();
});

test('dentro del chat existente, el programa que está cambiando deja de ofrecerse y la tarjeta nombra la lista como está escrita', async (t) => {
  const speak = following(t);
  const net = network(t, { 'claude-code': { state: 'outdated' }, codex: { state: 'same' } });
  const room = { id: 'donde', name: 'Plan de obra', repo: null } as unknown as Room;
  const options = { canLaunch: true, canConnect: true, mcpUrl: 'http://127.0.0.1:4310/mcp' };
  const { container } = await mount(t, createElement(ExistingChat, { room, options }));
  await settled();
  const claude = container.querySelector('section.program-connection')!;
  const where = () => [
    container.querySelector('label[for="invitation-program"]')!.textContent,
    ...[...container.querySelectorAll('#invitation-program option')].map((option) => `${(option as HTMLOptionElement).value}=${option.textContent}`),
  ];
  const status = () => claude.querySelector('[role="status"]')!.textContent;

  await said(speak, where, (P) => [...P.where, 'claude-code=Claude Code', 'codex=Codex']);
  assert.equal(claude.querySelector('code'), null);
  assert.equal(MCP_SERVER_NAME, 'salas');

  const sending = held();
  net.changes.push(sending.answer);
  await open(claude);
  await click(buttonOf(claude, es.update));
  await said(speak, where, (P) => [...P.where, 'codex=Codex']);
  net.now['claude-code'] = { state: 'same' };
  sending.release(answer(200, { state: 'same' }));
  await settled();
  await said(speak, where, (P) => [...P.where, 'claude-code=Claude Code', 'codex=Codex']);
  await said(speak, () => [status(), status().includes(where()[0]!)], (P) => [P.updated('Claude Code', where()[0]!), true]);
  assert.deepEqual(net.sent, [READ['claude-code'], READ.codex, change('claude-code', 'update'), READ['claude-code']]);
});
