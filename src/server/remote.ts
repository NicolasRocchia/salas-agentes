import Fastify, { type FastifyInstance } from 'fastify';
import { isRemoteToken, type Agents } from './agents.ts';
import type { Changes } from './changes.ts';
import type { Documents } from './documents.ts';
import { Invitations } from './invitations.ts';
import { createMcpEndpoint } from './mcp.ts';
import { bearerToken, routeMcp } from './mcp-route.ts';
import { RepoEditor } from './repo-edit.ts';
import { Repos } from './repo.ts';
import type { Rooms } from './rooms.ts';
import type { Runs } from './runs.ts';

export interface RemoteOptions {
  agents: Agents;
  rooms: Rooms;
  documents: Documents;
  changes: Changes;
  runs: Runs;
  allowedHosts: string[];
  invitations?: Invitations;
}

// Es lo único que puede publicar un túnel: sin la API, que no pide credencial y actúa como la persona.
export function createRemoteApp(options: RemoteOptions): FastifyInstance {
  const { agents, rooms, documents, changes, runs, allowedHosts } = options;
  const app = Fastify({ forceCloseConnections: true });
  const hosts = new Set(allowedHosts);

  app.addHook('onRequest', async (request, reply) => {
    const { host, origin } = request.headers;
    // Los agentes no mandan Origin: si viene, el pedido sale de una página web.
    if (!host || !hosts.has(host) || origin !== undefined) {
      return reply.code(403).send({ message: 'Origen no permitido.' });
    }
  });

  const repos = new Repos(rooms, changes);
  const mcp = createMcpEndpoint({ agents, rooms, documents, repos, editor: new RepoEditor(repos, changes), runs, invitations: options.invitations ?? new Invitations(), entrance: 'remote' });
  app.addHook('preClose', () => mcp.close());

  // Que el token exista no alcanza: cualquiera obtiene una key entrando por la entrada local.
  routeMcp(app, mcp, (authorization) => {
    const token = bearerToken(authorization);
    return token && isRemoteToken(token) && agents.idByToken(token) ? { token } : null;
  });

  return app;
}
