import { mkdirSync } from 'node:fs';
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

interface ServerOptions {
  dataDir: string;
  port: number;
  extraPorts?: number[];
  pickFolder?: PickFolder;
}

export async function startServer({ dataDir, port, extraPorts = [], pickFolder }: ServerOptions) {
  mkdirSync(dataDir, { recursive: true });
  const db = openDatabase(join(dataDir, 'salas.db'));
  const rooms = new Rooms(db, join(dataDir, 'salas'));
  const documents = new Documents(db, rooms);
  const changes = new Changes(db, rooms);
  const moderator = new Moderator({
    rooms,
    documents,
    changes,
    adapters: [new ClaudeCodeAdapter(), new CodexAdapter()],
    mcpUrl: `http://${HOST}:${port}/mcp`,
  });
  const app = await createApp({
    agents: new Agents(db),
    rooms,
    documents,
    changes,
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
