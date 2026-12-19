import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { chatArguments, createChatLauncher, quoteWindowsArg, type ChatLauncherIO } from '../src/server/open-chat.ts';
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
