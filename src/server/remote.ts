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
  only?: (agentId: string) => boolean;
  // Para una entrada publicada en internet: cuánto atiende en total, sin importar de quién venga.
  limits?: { perMinute: number; atOnce: number };
  bodyLimit?: number;
}

const BUSY = 'La entrada está recibiendo demasiados pedidos. Probá de nuevo en un rato.';
// Cuánto puede tardar en llegar un pedido entero: quien lo manda de a gotas no se queda con un lugar.
const REQUEST_TIMEOUT_MS = 30_000;

// Es lo único que puede publicar un túnel: sin la API, que no pide credencial y actúa como la persona.
export function createRemoteApp(options: RemoteOptions): FastifyInstance {
  const { agents, rooms, documents, changes, runs, allowedHosts } = options;
  const app = Fastify({
    forceCloseConnections: true,
    ...(options.bodyLimit !== undefined && { bodyLimit: options.bodyLimit }),
    ...(options.limits && { requestTimeout: REQUEST_TIMEOUT_MS }),
  });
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
    const id = token && isRemoteToken(token) ? agents.idByToken(token) : undefined;
    return token && id && (options.only?.(id) ?? true) ? { token } : null;
  });

  // Después de identificar: quien no trae una credencial válida ya se fue con un 401, sin que se lea su pedido ni gaste este cupo.
  // Y como solo esa ruta identifica, lo que pida cualquier otra tampoco se lee ni lo gasta.
  const { limits } = options;
  if (limits) {
    let recent: number[] = [];
    let open = 0;
    app.addHook('preParsing', async (request, reply) => {
      if (!request.caller) return reply.code(404).send({ message: 'No existe.' });
      const now = Date.now();
      recent = recent.filter((at) => now - at < 60_000);
      if (recent.length >= limits.perMinute || open >= limits.atOnce) return reply.code(429).header('Retry-After', '10').send({ message: BUSY });
      recent.push(now);
      open++;
      reply.raw.once('close', () => open--);
    });
  }

  return app;
}
