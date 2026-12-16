import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOST } from '../shared/network.ts';
import { ClaudeCodeAdapter } from './adapters/claude-code.ts';
import { CodexAdapter } from './adapters/codex.ts';
import { Agents } from './agents.ts';
import { createApp, type PickFolder } from './app.ts';
import { Changes } from './changes.ts';
import { openDatabase } from './db.ts';
import { Documents } from './documents.ts';
import { Moderator } from './moderator.ts';
import { projectRoot } from './paths.ts';
import { Rooms } from './rooms.ts';
import { Runs } from './runs.ts';

// Fuera de salas-data: ahí, los módulos que le falten al repo se tomarían del node_modules de esta app.
const runsDir = (dataDir: string) =>
  join(
    realpathSync.native(tmpdir()),
    `salas-corridas-${createHash('sha256').update(realpathSync.native(dataDir)).digest('hex').slice(0, 8)}`,
  );

interface ServerOptions {
  dataDir: string;
  port: number;
  extraPorts?: number[];
  pickFolder?: PickFolder;
}

async function requireFreePort(port: number): Promise<void> {
  const server = createServer().listen(port, HOST);
  await once(server, 'listening');
  server.close();
  await once(server, 'close');
}

export async function startServer({ dataDir, port, extraPorts = [], pickFolder }: ServerOptions) {
  // Antes de abrir la base: migrarla rompería otra copia de la app, más vieja, que siga abierta.
  await requireFreePort(port);
  mkdirSync(dataDir, { recursive: true });
  const db = openDatabase(join(dataDir, 'salas.db'));
  const rooms = new Rooms(db, join(dataDir, 'salas'));
  const documents = new Documents(db, rooms);
  const changes = new Changes(db, rooms);
  const runs = new Runs({ db, rooms, changes, dir: runsDir(dataDir) });
  const moderator = new Moderator({
    rooms,
    documents,
    changes,
    runs,
    adapters: [new ClaudeCodeAdapter(), new CodexAdapter()],
    mcpUrl: `http://${HOST}:${port}/mcp`,
  });
  const app = await createApp({
    agents: new Agents(db),
    rooms,
    documents,
    changes,
    runs,
    moderator,
    allowedHosts: [port, ...extraPorts].flatMap((each) => [`${HOST}:${each}`, `localhost:${each}`]),
    webDir: join(projectRoot, 'dist/web'),
    ...(pickFolder && { pickFolder }),
  });

  try {
    await app.listen({ host: HOST, port });
    moderator.start();
  } catch (error) {
    await app.close();
    db.close();
    throw error;
  }

  return {
    rooms,
    close: async () => {
      await app.close();
      db.close();
    },
  };
}

export const isPortInUse = (error: unknown) => (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
