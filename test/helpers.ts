import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { RoomEvent, ServerMessage } from '../src/shared/types.ts';
import { Agents } from '../src/server/agents.ts';
import type { AlertLevels } from '../src/server/alert-levels.ts';
import { createApp } from '../src/server/app.ts';
import type { AdapterEvent, AgentAdapter, Detection, TurnRequest } from '../src/server/adapters/adapter.ts';
import { Changes } from '../src/server/changes.ts';
import type { Connections } from '../src/server/connections.ts';
import { openDatabase } from '../src/server/db.ts';
import { Documents } from '../src/server/documents.ts';
import { RequestError } from '../src/server/errors.ts';
import { Moderator } from '../src/server/moderator.ts';
import { Rooms } from '../src/server/rooms.ts';
import { Runs } from '../src/server/runs.ts';

const cleanups = new WeakMap<TestContext, (() => unknown)[]>();

function cleanupsOf(t: TestContext): (() => unknown)[] {
  const pending = cleanups.get(t);
  if (pending) return pending;
  const stack: (() => unknown)[] = [];
  cleanups.set(t, stack);
  t.after(async () => {
    const errors: unknown[] = [];
    while (stack.length > 0) {
      try {
        await stack.pop()!();
      } catch (error) {
        console.error('Falló un paso de la limpieza:', error);
        errors.push(error);
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, 'Falló la limpieza del test.');
  });
  return stack;
}

export function onEnd(t: TestContext, cleanup: () => unknown): void {
  cleanupsOf(t).push(cleanup);
}

export function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

export function refusalOf(act: () => unknown): unknown {
  try {
    act();
  } catch (error) {
    return error instanceof RequestError ? [error.statusCode, error.code] : error;
  }
  return null;
}

export function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'salas-'));
  // Va al final: Windows no deja borrar una carpeta que todavía usa la app o un git en marcha.
  cleanupsOf(t).unshift(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
}

export function openRooms(dir: string) {
  const db = openDatabase(join(dir, 'salas.db'));
  const rooms = new Rooms(db, join(dir, 'salas'));
  const changes = new Changes(db, rooms);
  const runs = new Runs({ db, rooms, changes, dir: join(realpathSync.native(dir), 'corridas') });
  return { db, agents: new Agents(db), rooms, documents: new Documents(db, rooms), changes, runs };
}

// Fuera del rango que reparte el sistema: ahí, otro test puede recibir el mismo puerto antes de que este lo abra.
export const PORTS = [20_000, 26_000] as const;
// Quien tiene abierto el puerto P + RESERVE tiene reservado P hasta que su proceso termina: entre que freePort prueba un puerto y el test lo abre, otro proceso de la suite podría recibir el mismo. Las reservas caen en el tramo que sigue a PORTS, del mismo tamaño.
export const RESERVE = PORTS[1] - PORTS[0];
const PORT_ATTEMPTS = 5;
// freePort no reparte dos veces un puerto en el mismo proceso: fetch guarda abiertas las conexiones de cada dirección, y a un servidor nuevo en el puerto de uno recién cerrado le mandaría el pedido por una que ya no existe.
const tried = new Set<number>();

function untriedPort(cause: unknown): number {
  if (tried.size === PORTS[1] - PORTS[0]) throw new Error(`Este proceso ya probó todos los puertos entre ${PORTS[0]} y ${PORTS[1]}.`, { cause });
  for (;;) {
    const port = randomInt(...PORTS);
    if (tried.has(port)) continue;
    tried.add(port);
    return port;
  }
}

// Corta toda conexión: una ajena que quedara abierta no dejaría terminar al proceso, y hay programas que insisten contra un puerto fijo de este rango.
async function opened(port: number): Promise<Server> {
  const server = createServer((socket) => socket.destroy()).listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

export async function freePort(): Promise<number> {
  let cause: unknown;
  for (;;) {
    const port = untriedPort(cause);
    let reserve: Server | undefined;
    try {
      // Primero la reserva: probar un puerto que tiene otro proceso lo ocuparía un instante, justo cuando ese proceso puede estar por abrirlo.
      reserve = await opened(port + RESERVE);
      reserve.unref();
      const probe = await opened(port);
      probe.close();
      await once(probe, 'close');
      return port;
    } catch (error) {
      reserve?.close();
      if (!['EADDRINUSE', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      cause = error;
    }
  }
}

export async function startApp(t: TestContext, extraHosts: string[] = [], adapters: AgentAdapter[] = [], windowKey?: string, connections?: Connections, alertLevels?: AlertLevels) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await launchApp(t, extraHosts, adapters, windowKey, connections, alertLevels);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || attempt === PORT_ATTEMPTS) throw error;
    }
  }
}

async function launchApp(t: TestContext, extraHosts: string[], adapters: AgentAdapter[], windowKey: string | undefined, connections: Connections | undefined, alertLevels: AlertLevels | undefined) {
  const dir = tempDir(t);
  const { db, agents, rooms, documents, changes, runs } = openRooms(dir);
  const port = await freePort();
  const host = `127.0.0.1:${port}`;
  const moderator = new Moderator({ rooms, documents, changes, runs, adapters, mcpUrl: `http://${host}/mcp` });
  const app = await createApp({
    agents,
    rooms,
    documents,
    changes,
    runs,
    moderator,
    allowedHosts: [host, ...extraHosts],
    ...(windowKey && { windowKey }),
    ...(connections && { connections }),
    ...(alertLevels && { alertLevels }),
  });
  onEnd(t, async () => {
    await app.close();
    db.close();
  });
  await app.listen({ host: '127.0.0.1', port });
  moderator.start();
  return { app, db, agents, rooms, documents, changes, runs, moderator, dir, port, host, origin: `http://${host}` };
}

const TASKS_VERSION = '2026-07-28';

export interface TaskCaller {
  token?: string;
  capable?: boolean;
}

export async function callWithTasks(origin: string, method: string, params: object, name: string, { token, capable = true }: TaskCaller = {}): Promise<Record<string, any>> {
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': TASKS_VERSION,
    'io.modelcontextprotocol/clientInfo': { name: 'pruebas', version: '1' },
    'io.modelcontextprotocol/clientCapabilities': capable ? { extensions: { 'io.modelcontextprotocol/tasks': {} } } : {},
  };
  const response = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {
      Connection: 'close',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': TASKS_VERSION,
      'Mcp-Method': method,
      'Mcp-Name': name,
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta } }),
  });
  const text = await response.text();
  return JSON.parse(text.startsWith('{') ? text : /^data: (\{.*)$/m.exec(text)![1]!);
}

export function upgradeStatus(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const attempt = request(url, {
      agent: false,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        ...headers,
      },
    });
    attempt.on('upgrade', (response, socket) => {
      socket.destroy();
      resolve(response.statusCode ?? 0);
    });
    attempt.on('response', (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    attempt.on('error', reject);
    attempt.end();
  });
}

export async function connect(t: TestContext, app: Awaited<ReturnType<typeof createApp>>, host: string) {
  const socket = await app.injectWS('/ws', { headers: { host, origin: `http://${host}` } });
  onEnd(t, () => socket.terminate());
  const received: ServerMessage[] = [];
  socket.on('message', (raw: Buffer) => received.push(JSON.parse(raw.toString())));
  return {
    received,
    events: (): RoomEvent[] =>
      received.flatMap((message) => (message.type === 'events' ? message.events : [])),
    subscribe: (roomId: string, since = 0) =>
      socket.send(JSON.stringify({ type: 'subscribe', roomId, since })),
    sendRaw: (raw: string) => socket.send(raw),
    close: () => socket.terminate(),
  };
}

export async function runAdapter(
  adapter: AgentAdapter,
  request: Partial<TurnRequest> = {},
  signal = new AbortController().signal,
) {
  const events: AdapterEvent[] = [];
  const full: TurnRequest = {
    sessionId: null,
    system: 'sistema',
    prompt: 'hola',
    model: null,
    workdir: import.meta.dirname,
    mcpUrl: 'http://127.0.0.1:1/mcp',
    token: 'salas_secreto',
    ...request,
  };
  for await (const event of adapter.run(full, signal)) events.push(event);
  const last = events.at(-1);
  if (last?.type !== 'result') throw new Error('El adaptador terminó sin resultado.');
  return { events, result: last.result };
}

export function commandOf(events: AdapterEvent[]): string {
  const launched = events.find((event) => event.type === 'launched');
  if (!launched) throw new Error('El adaptador no informó el comando.');
  return launched.command;
}

export const unusable = (found: Detection) => (found.ok ? null : { reason: found.reason, status: found.problem.statusCode, ...found.problem.problem });

// Fuera de Windows, el código con que termina un programa entra en un byte.
export const exitCodeOf = (code: number) => (process.platform === 'win32' ? code : code % 256);

const UNTIL_MS = 60_000;

export async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + UNTIL_MS;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('La condición no se cumplió a tiempo.');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
