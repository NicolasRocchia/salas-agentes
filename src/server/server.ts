import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOST, MCP_SERVER_NAME } from '../shared/network.ts';
import type { InstallLanguage } from '../shared/texts/index.ts';
import { ClaudeCodeAdapter } from './adapters/claude-code.ts';
import { CodexAdapter } from './adapters/codex.ts';
import { Agents } from './agents.ts';
import type { AlertLevels } from './alert-levels.ts';
import { createApp, type PickFolder } from './app.ts';
import { Changes } from './changes.ts';
import { openDatabase, type VersionHelp } from './db.ts';
import { Documents } from './documents.ts';
import { adoptLanguage, type ChooseLanguage } from './installation.ts';
import { Invitations } from './invitations.ts';
import { Door } from './door.ts';
import type { Line } from './line.ts';
import { Metasalas } from './metasalas.ts';
import { Moderator } from './moderator.ts';
import { Connections, nativeConnectionsIO } from './connections.ts';
import { createChatLauncher } from './open-chat.ts';
import { projectRoot } from './paths.ts';
import { createRemoteApp, type RemoteOptions } from './remote.ts';
import { Rooms } from './rooms.ts';
import { Runs } from './runs.ts';
import { Tunnel, type Outlet } from './tunnel.ts';
import { createUpdateCheck } from './update.ts';

// Fuera de salas-data: ahí, los módulos que le falten al repo se tomarían del node_modules de esta app.
const runsDir = (dataDir: string) =>
  join(
    realpathSync.native(tmpdir()),
    `salas-corridas-${createHash('sha256').update(realpathSync.native(dataDir)).digest('hex').slice(0, 8)}`,
  );

interface ServerOptions {
  dataDir: string;
  port: number;
  remotePort?: number;
  extraPorts?: number[];
  pickFolder?: PickFolder;
  openLocalChats?: boolean;
  windowKey?: string;
  versionHelp?: VersionHelp;
  appVersion?: string;
  alertLevels?: AlertLevels;
  tunnel?: (port: number) => Outlet;
  line?: Line;
  chooseLanguage?: ChooseLanguage;
  offeredLanguages?: readonly InstallLanguage[];
}

const hostsOf = (port: number) => [`${HOST}:${port}`, `localhost:${port}`];

async function requireFreePort(port: number): Promise<void> {
  const server = createServer().listen(port, HOST);
  await once(server, 'listening');
  server.close();
  await once(server, 'close');
}

// Si falla, la app abre igual: solo la necesitan los agentes de otra PC.
async function openRemote(shared: Omit<RemoteOptions, 'allowedHosts'>, port: number) {
  const remote = createRemoteApp({ ...shared, allowedHosts: hostsOf(port) });
  try {
    await remote.listen({ host: HOST, port });
  } catch (error) {
    console.error(`No se pudo abrir la entrada para agentes remotos en el puerto ${port}:`, error);
  }
  return remote;
}

export async function startServer({ dataDir, port, remotePort, extraPorts = [], pickFolder, openLocalChats = false, windowKey, versionHelp, appVersion, alertLevels, line, tunnel = (publicPort) => line?.outlet(publicPort) ?? new Tunnel({ port: publicPort }), chooseLanguage, offeredLanguages }: ServerOptions) {
  // Antes de abrir la base: migrarla rompería otra copia de la app, más vieja, que siga abierta.
  await requireFreePort(port);
  mkdirSync(dataDir, { recursive: true });
  const db = openDatabase(join(dataDir, 'salas.db'), versionHelp);
  try {
    await adoptLanguage(db, chooseLanguage, offeredLanguages);
  } catch (error) {
    db.close();
    throw error;
  }
  const rooms = new Rooms(db, join(dataDir, 'salas'));
  const documents = new Documents(db, rooms);
  const changes = new Changes(db, rooms);
  const runs = new Runs({ db, rooms, changes, dir: runsDir(dataDir) });
  const localMcpUrl = `http://${HOST}:${port}/mcp`;
  const moderator = new Moderator({
    rooms,
    documents,
    changes,
    runs,
    adapters: [new ClaudeCodeAdapter(), new CodexAdapter()],
    mcpUrl: localMcpUrl,
  });
  const shared = { agents: new Agents(db), rooms, documents, changes, runs, invitations: new Invitations() };
  const metasalas: Metasalas = new Metasalas({
    db,
    agents: shared.agents,
    rooms,
    ...(line && { line }),
    outlet: new Door({ remote: shared, tunnel, isVoice: (agentId) => metasalas.isVoice(agentId) }),
  });
  const app = await createApp({
    ...shared,
    metasalas,
    moderator,
    allowedHosts: [port, ...extraPorts].flatMap(hostsOf),
    webDir: join(projectRoot, 'dist/web'),
    localMcpUrl,
    ...(pickFolder && { pickFolder }),
    ...(alertLevels && { alertLevels }),
    ...(openLocalChats && { openChat: createChatLauncher(join(dataDir, 'chats'), localMcpUrl) }),
    ...(windowKey && { windowKey, connections: new Connections({ name: MCP_SERVER_NAME, url: localMcpUrl }, nativeConnectionsIO(join(dataDir, 'conexiones'))) }),
    ...(appVersion && process.env.SALAS_SIN_ACTUALIZACIONES !== '1' && { updateCheck: createUpdateCheck(appVersion) }),
  });

  try {
    await app.listen({ host: HOST, port });
    moderator.start();
  } catch (error) {
    await app.close();
    db.close();
    throw error;
  }
  const remote = remotePort === undefined ? null : await openRemote(shared, remotePort);
  metasalas.start();

  return {
    rooms,
    close: async () => {
      await metasalas.close();
      await line?.close();
      await remote?.close();
      await app.close();
      db.close();
    },
  };
}

export const isPortInUse = (error: unknown) => (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
