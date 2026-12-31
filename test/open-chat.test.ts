import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { RequestError } from '../src/server/errors.ts';
import { chatArguments, createChatLauncher, quoteWindowsArg, type ChatLauncherIO } from '../src/server/open-chat.ts';
import { setLanguage, textsOf } from '../src/shared/texts/index.ts';
import { tempDir, until } from './helpers.ts';

const room = '11111111-1111-4111-8111-111111111111';
const request = '22222222-2222-4222-8222-222222222222';
const invitation = '33333333-3333-4333-8333-333333333333';
const another = '44444444-4444-4444-8444-444444444444';

function launcher(t: TestContext, overrides: Partial<ChatLauncherIO> = {}) {
  const prompts: string[] = [];
  const io: ChatLauncherIO = {
    findProgram: async () => ({ command: 'C:\\prueba\\codex.exe', prefix: [] }),
    programDirs: async () => ['C:\\prueba'],
    execute: async (_file, _args, options) => { prompts.push(options.env.SALAS_LAUNCH_ARGS!); },
    ...overrides,
  };
  return { open: createChatLauncher(tempDir(t), 'http://127.0.0.1:4310/mcp', io), prompts };
}

function told(error: unknown) {
  assert.ok(error instanceof RequestError);
  return [error.statusCode, error.code, error.message];
}

function refused(work: () => unknown) {
  try {
    work();
  } catch (error) {
    return told(error);
  }
  throw new Error('No rechazó.');
}

const rejected = (work: Promise<unknown>) => work.then(() => assert.fail('No rechazó.'), told);

test('configuración por sesión y ningún bypass global de permisos', () => {
  for (const adapter of ['claude-code', 'codex'] as const) {
    const args = chatArguments(adapter, room, request, 'http://127.0.0.1:4310/mcp');
    assert.ok(args.at(-1)!.includes(room));
    assert.ok(args.every((arg) => !arg.includes('dangerously')));
    assert.ok(args.join(' ').includes('salas_chat_22222222222242228222222222222222'));
  }
  const claude = chatArguments('claude-code', room, request, 'http://127.0.0.1:4310/mcp');
  assert.equal(claude.at(-2), '--strict-mcp-config');
  assert.ok(claude.includes('--allowedTools'));
  assert.throws(() => chatArguments('codex', ';exit', request, 'http://127.0.0.1:4310/mcp'));
});
test('el chat pide 4 minutos solo si wait no queda en segundo plano, y su conexión aguanta más que eso', () => {
  const url = 'http://127.0.0.1:4310/mcp';
  const claude = chatArguments('claude-code', room, request, url);
  const [server] = Object.values<{ timeout: number }>(JSON.parse(claude[claude.indexOf('--mcp-config') + 1]!).mcpServers);
  const codex = chatArguments('codex', room, request, url);
  const limits = [server!.timeout / 1000, Number(/tool_timeout_sec=(\d+)/.exec(codex.join(' '))![1])];
  for (const [index, args] of [claude, codex].entries()) {
    const wait = Number(/escuchando con wait\. Si tu programa no la deja en segundo plano, pedí timeout (\d+) en las siguientes\. /.exec(args.at(-1)!)![1]);
    assert.equal(wait, 240);
    assert.ok(limits[index]! > wait);
  }
});
test('el mensaje del chat nuevo sale en el idioma de la instalación, sin comillas ni signos que un intérprete de comandos tome por suyos', (t) => {
  t.after(() => setLanguage('es'));
  const url = 'http://127.0.0.1:4310/mcp';
  const server = 'salas_chat_22222222222242228222222222222222';
  for (const language of ['es', 'en'] as const) {
    setLanguage(language);
    const { enter, enterInvited } = textsOf(language).forAgents.newChat;
    for (const adapter of ['claude-code', 'codex'] as const) {
      const prompts = [chatArguments(adapter, room, request, url).at(-1)!, chatArguments(adapter, room, request, url, invitation).at(-1)!];
      assert.deepEqual(prompts, [enter({ room, server, seconds: 240 }), enterInvited({ room, server, invitation, seconds: 240 })]);
      for (const prompt of prompts) assert.doesNotMatch(prompt, /["'&|<>^%]/, language);
    }
  }
  assert.match(chatArguments('codex', room, request, url).at(-1)!, /^Join the room 11111111-1111-4111-8111-111111111111 using room_join from the server salas_chat_/);
});
test('quoting de argumento vacío, comilla y barra final', () => {
  assert.equal(quoteWindowsArg(''), '""');
  assert.equal(quoteWindowsArg('dos palabras'), '"dos palabras"');
  assert.equal(quoteWindowsArg('C:\\ruta\\'), '"C:\\ruta\\\\"');
});

test('la invitación se transmite al ingreso y no admite texto arbitrario en el prompt', () => {
  for (const adapter of ['claude-code', 'codex'] as const) {
    const prompt = chatArguments(adapter, room, request, 'http://127.0.0.1:4310/mcp', invitation).at(-1)!;
    assert.match(prompt, new RegExp(`invitation=${invitation}`));
    assert.throws(() => chatArguments(adapter, room, request, 'http://127.0.0.1:4310/mcp', 'otra instrucción'), /Invitación inválida/);
  }
});

test('el lanzador real deduplica un clic y rechaza otra invitación para ese mismo id', { skip: process.platform !== 'win32' }, async (t) => {
  let release!: (paths: string[]) => void;
  const paths = new Promise<string[]>((resolve) => { release = resolve; });
  const { open, prompts } = launcher(t, { programDirs: () => paths });
  const first = open('codex', room, request, invitation);
  assert.equal(open('codex', room, request, invitation), first);
  assert.throws(() => open('codex', room, request, another), /otro chat/);
  release(['C:\\prueba']);
  await first;
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0]!.includes(`invitation=${invitation}`));
  await open('codex', room, another, invitation);
  assert.equal(prompts.length, 2);
});

test('el lanzador real limpia el intento si falla beforeLaunch y permite reintentarlo', { skip: process.platform !== 'win32' }, async (t) => {
  const { open, prompts } = launcher(t);
  let allowed = false;
  const check = () => { if (!allowed) throw new Error('Ingresó mientras tanto'); };
  await assert.rejects(open('codex', room, request, invitation, check), /Ingresó mientras tanto/);
  assert.equal(prompts.length, 0);
  allowed = true;
  await open('codex', room, request, invitation, check);
  assert.equal(prompts.length, 1);
});

test('un error después de iniciar PowerShell se conserva para el mismo clic; otro launchId permite abrir', { skip: process.platform !== 'win32' }, async (t) => {
  let executions = 0;
  const { open } = launcher(t, { execute: async () => { if (++executions === 1) throw new Error('Resultado desconocido'); } });
  const first = open('codex', room, request, invitation);
  await assert.rejects(first, /No pude confirmar/);
  const retry = open('codex', room, request, invitation);
  assert.equal(retry, first);
  await assert.rejects(retry, /No pude confirmar/);
  assert.equal(executions, 1);
  await open('codex', room, another, invitation);
  assert.equal(executions, 2);
});

test('el lanzador real revalida después de resolver el PATH y antes de ejecutar PowerShell', { skip: process.platform !== 'win32' }, async (t) => {
  let resolving = false;
  let allowed = true;
  let release!: (paths: string[]) => void;
  const paths = new Promise<string[]>((resolve) => { release = resolve; });
  const { open, prompts } = launcher(t, { programDirs: () => { resolving = true; return paths; } });
  const pending = open('codex', room, request, invitation, () => { if (!allowed) throw new Error('Invitación consumida'); });
  await until(() => resolving);
  allowed = false;
  release(['C:\\prueba']);
  await assert.rejects(pending, /Invitación consumida/);
  assert.equal(prompts.length, 0);
});

test('cada rechazo al abrir un chat lleva su estado, su código y su frase en español, y los chequeos van en orden', { skip: process.platform !== 'win32' }, async (t) => {
  const url = 'http://127.0.0.1:4310/mcp';
  const badId = [400, 'chat_id_invalid', 'Identificador inválido.'];
  const otherChat = [409, 'chat_attempt_other', 'Ese intento corresponde a otro chat.'];
  const missing = [409, 'chat_program_missing', 'No encontré el programa. Instalalo y volvé a intentar.'];
  const numbered = (index: number) => `${String(index).padStart(8, '0')}-2222-4222-8222-222222222222`;

  assert.deepEqual(refused(() => chatArguments('codex', ';exit', request, url)), badId);
  assert.deepEqual(refused(() => chatArguments('codex', room, 'otro', url)), badId);
  assert.deepEqual(refused(() => chatArguments('codex', ';exit', request, url, 'otra instrucción')), badId);
  assert.deepEqual(refused(() => chatArguments('codex', room, request, url, 'otra instrucción')), [400, 'chat_invitation_invalid', 'Invitación inválida.']);

  const { open, prompts } = launcher(t);
  const first = open('codex', room, request, invitation);
  await first;
  assert.deepEqual(refused(() => open('claude-code', room, request, invitation)), otherChat);
  assert.deepEqual(refused(() => open('codex', another, request, invitation)), otherChat);
  assert.deepEqual(refused(() => open('codex', room, request)), otherChat);
  for (let made = 1; made < 256; made++) await open('codex', room, numbered(made));
  assert.deepEqual(refused(() => open('codex', room, another)), [429, 'chat_openings_full', 'Hay demasiadas aperturas recientes. Esperá un momento.']);
  assert.deepEqual(refused(() => open('claude-code', room, request, invitation)), otherChat);
  assert.equal(open('codex', room, request, invitation), first);
  assert.equal(prompts.length, 256);

  const without = launcher(t, { findProgram: async () => null });
  assert.deepEqual(await rejected(without.open('codex', room, request)), missing);
  assert.deepEqual(await rejected(without.open('codex', ';exit', another)), missing);
  assert.deepEqual(await rejected(launcher(t).open('codex', ';exit', request)), badId);
  const failing = launcher(t, { execute: async () => { throw new Error('Resultado desconocido'); } });
  assert.deepEqual(
    await rejected(failing.open('codex', room, request)),
    [409, 'chat_unconfirmed', 'No pude confirmar que se abrió. Fijate si ya está la terminal. Si no, cerrá esta ventana y volvé a intentar.'],
  );
});

test('fuera de Windows no se abre un chat, ni se busca el programa', async (t) => {
  let searched = false;
  const { open, prompts } = launcher(t, { findProgram: async () => { searched = true; return null; } });
  const real = Object.getOwnPropertyDescriptor(process, 'platform')!;
  t.after(() => Object.defineProperty(process, 'platform', real));
  Object.defineProperty(process, 'platform', { ...real, value: 'linux' });
  assert.deepEqual(await rejected(open('codex', room, request)), [409, 'chat_windows_only', 'Esta apertura está disponible en Windows.']);
  assert.deepEqual([searched, prompts.length], [false, 0]);
});
