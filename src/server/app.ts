import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { ADAPTER_IDS, isModelName, MAX_MODEL_CHARS, type AdapterId } from '../shared/adapters.ts';
import { WINDOW_HEADER } from '../shared/network.ts';
import { currentLanguage } from '../shared/texts/index.ts';
import {
  ALERT_LEVELS,
  MAX_MESSAGE_CHARS,
  MAX_MESSAGES_PER_ROUND,
  MAX_ROLE_CHARS,
  type AdapterStatus,
  type AlertLevel,
  type ClientMessage,
  type DocumentBackup,
  type RoomRules,
  type ServerMessage,
  type Via,
} from '../shared/types.ts';
import type { AdapterState } from './adapters/adapter.ts';
import type { Agents } from './agents.ts';
import type { AlertLevels } from './alert-levels.ts';
import { MAX_ATTACHMENTS, MAX_IMAGE_BYTES } from './attachments.ts';
import type { Changes } from './changes.ts';
import type { Connections } from './connections.ts';
import { HUMAN_ID } from './db.ts';
import type { Documents } from './documents.ts';
import { refusal, RequestError } from './errors.ts';
import { createFirstRoom } from './first-room.ts';
import { Invitations } from './invitations.ts';
import type { Metasalas } from './metasalas.ts';
import type { InvitationStatus } from '../shared/invitations.ts';
import { createMcpEndpoint } from './mcp.ts';
import type { OpenChat } from './open-chat.ts';
import { bearerToken, MCP_PATH, routeMcp } from './mcp-route.ts';
import { record } from './recordText.ts';
import { requireGitFolder } from './git.ts';
import type { Moderator } from './moderator.ts';
import { RepoEditor } from './repo-edit.ts';
import { Repos } from './repo.ts';
import { MAX_RAISE_CHARS, type Rooms } from './rooms.ts';
import type { Runs } from './runs.ts';
import type { UpdateCheck } from './update.ts';

export type PickFolder = () => Promise<string | null>;

interface AppOptions {
  agents: Agents;
  rooms: Rooms;
  documents: Documents;
  changes: Changes;
  runs: Runs;
  moderator: Moderator;
  allowedHosts: string[];
  webDir?: string;
  pickFolder?: PickFolder;
  openChat?: OpenChat;
  localMcpUrl?: string;
  windowKey?: string;
  updateCheck?: UpdateCheck;
  invitations?: Invitations;
  connections?: Connections;
  alertLevels?: AlertLevels;
  metasalas?: Metasalas;
}

const READ_METHODS = new Set(['GET', 'HEAD']);
const ARCHIVE_ROUTES = new Set(['/api/rooms/:id/archive', '/api/rooms/:id/restore']);

const digest = (value: string) => createHash('sha256').update(value).digest();

function viaOf(request: FastifyRequest, windowKey: string | undefined): Via {
  if (!windowKey) return 'unknown';
  const sent = request.headers[WINDOW_HEADER];
  return typeof sent === 'string' && timingSafeEqual(digest(sent), digest(windowKey)) ? 'window' : 'other';
}

function parseClientMessage(raw: string): ClientMessage | null {
  try {
    const message = JSON.parse(raw);
    const valid =
      message?.type === 'subscribe' &&
      typeof message.roomId === 'string' &&
      Number.isSafeInteger(message.since) &&
      message.since >= 0;
    return valid ? message : null;
  } catch {
    return null;
  }
}

export async function createApp(options: AppOptions): Promise<FastifyInstance> {
  const { agents, rooms, documents, changes, runs, moderator, allowedHosts, webDir, pickFolder, openChat, localMcpUrl, windowKey, updateCheck, connections, alertLevels, metasalas } = options;
  const app = Fastify({ forceCloseConnections: true });
  const invitations = options.invitations ?? new Invitations();
  const hosts = new Set(allowedHosts);
  const origins = new Set(allowedHosts.map((host) => `http://${host}`));

  // Va antes del control de origen: el plugin solo cierra los sockets rechazados si su hook corrió primero.
  await app.register(fastifyWebsocket);

  app.addHook('onSend', async (_request, reply, payload) => {
    // Otra página no debe poder superponer controles sobre la interfaz de Salas.
    // Una política adicional conserva las restricciones propias de los adjuntos.
    const existing = reply.getHeader('Content-Security-Policy');
    reply.header('Content-Security-Policy', [existing, "frame-ancestors 'none'"].filter(Boolean).join(', '));
    reply.header('X-Frame-Options', 'DENY');
    return payload;
  });

  app.addHook('onRequest', async (request, reply) => {
    const { host, origin, upgrade } = request.headers;
    const isMcp = request.routeOptions.url === MCP_PATH;
    const needsOrigin = !isMcp && (!READ_METHODS.has(request.method) || upgrade !== undefined);
    const originAllowed = origin === undefined ? !needsOrigin : origins.has(origin);
    if (!host || !hosts.has(host) || !originAllowed) {
      return reply.code(403).send(refusal(403, 'origin_not_allowed').problem);
    }
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send(error instanceof RequestError ? error.problem : { message: error.message });
    }
    console.error(error);
    return reply.code(500).send(refusal(500, 'internal').problem);
  });

  // Una sala archivada se lee y no se cambia. Corre con el pedido ya leído, sin esperas hasta la ruta: así no se archiva en el medio.
  app.addHook<{ Params: { id: string } }>('preHandler', ({ method, routeOptions: { url }, params }, _reply, done) => {
    if (!READ_METHODS.has(method) && url?.startsWith('/api/rooms/:id/') && !ARCHIVE_ROUTES.has(url)) rooms.requireActive(params.id);
    done();
  });

  app.get('/api/rooms', async () => rooms.list());

  app.get('/api/update', async () => ({ latest: (await updateCheck?.()) ?? null }));

  app.get('/api/language', async (_request, reply) => reply.header('Cache-Control', 'no-store').send({ language: currentLanguage() }));

  app.get('/api/me', async () => ({ name: agents.nameOf(HUMAN_ID) }));

  app.put<{ Body: { name: string } }>(
    '/api/me',
    {
      schema: {
        body: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string', maxLength: 64 } } },
      },
    },
    async (request) => {
      const renamed = agents.renameHuman(request.body.name);
      if (renamed) {
        const told = record().person.renamed({ former: renamed.before, name: renamed.after });
        for (const { id, archived } of rooms.list()) if (!archived) rooms.addNotice(id, told);
      }
      return { name: agents.nameOf(HUMAN_ID) };
    },
  );

  app.post<{ Body: { name: string; metasala?: boolean } }>(
    '/api/rooms',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name'],
          properties: { name: { type: 'string', maxLength: 80, pattern: '\\S' }, metasala: { type: 'boolean' } },
        },
      },
    },
    async (request, reply) => reply.code(201).send(rooms.create(request.body.name.trim(), undefined, request.body.metasala === true)),
  );

  app.put<{ Params: { id: string }; Body: { name: string } }>(
    '/api/rooms/:id/name',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name'],
          properties: { name: { type: 'string', maxLength: 80, pattern: '\\S' } },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      rooms.rename(id, request.body.name.trim());
      return rooms.find(id);
    },
  );

  app.post<{ Params: { id: string }; Body: { cuts?: boolean } | undefined }>('/api/rooms/:id/archive', async (request) => {
    const { id } = rooms.find(request.params.id);
    metasalas?.requireNotJoining(id);
    moderator.archive(id, request.body?.cuts === true);
    return rooms.find(id);
  });

  app.post<{ Params: { id: string } }>('/api/rooms/:id/restore', async (request) => {
    const { id } = rooms.find(request.params.id);
    rooms.setArchived(id, false);
    return rooms.find(id);
  });

  const firstRoom = createFirstRoom(agents, rooms, moderator);
  app.post<{ Body: { clientId: string; name: string; adapter: AdapterId } }>(
    '/api/first-room',
    {
      schema: {
        body: {
          type: 'object',
          required: ['clientId', 'name', 'adapter'],
          additionalProperties: false,
          properties: {
            clientId: { type: 'string', pattern: '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' },
            name: { type: 'string', maxLength: 80, pattern: '\\S' },
            adapter: { type: 'string', enum: ADAPTER_IDS },
          },
        },
      },
    },
    async ({ body }, reply) => reply.code(201).send(await firstRoom(body.clientId, body.name.trim(), body.adapter)),
  );

  app.post<{ Params: { id: string }; Body: { body: string; clientId: string; blind?: boolean; attachments?: string[] } }>(
    '/api/rooms/:id/messages',
    {
      schema: {
        body: {
          type: 'object',
          required: ['body', 'clientId'],
          properties: {
            body: { type: 'string', maxLength: MAX_MESSAGE_CHARS },
            clientId: { type: 'string', minLength: 1, maxLength: 64 },
            blind: { type: 'boolean' },
            attachments: { type: 'array', maxItems: MAX_ATTACHMENTS, items: { type: 'string', maxLength: 64 } },
          },
        },
      },
    },
    async (request, reply) => {
      const { body, clientId, blind, attachments = [] } = request.body;
      if (!/\S/.test(body) && attachments.length === 0) throw refusal(400, 'empty_message');
      const { event, created } = rooms.postMessage({
        roomId: request.params.id,
        author: HUMAN_ID,
        body,
        clientId,
        ...(blind && { blind: true }),
        ...(attachments.length > 0 && { attachments }),
      });
      return reply.code(created ? 201 : 200).send(event);
    },
  );

  // Lo que sale de esta PC hacia otras personas lo decide la persona. Un agente con consola puede llamar a esta API,
  // pero no tiene la clave de la ventana; sin ventana (la app corrida desde el código) no hay con qué distinguirlos.
  const requireWindow = (request: FastifyRequest) => {
    if (viaOf(request, windowKey) === 'other') throw refusal(403, 'window_only');
  };

  if (metasalas) {
    app.get<{ Params: { id: string } }>('/api/rooms/:id/metasala', async (request) => ({ status: metasalas.status(rooms.find(request.params.id).id) }));

    app.post<{ Params: { id: string } }>('/api/rooms/:id/metasala', async (request) => {
      requireWindow(request);
      return { status: metasalas.create(rooms.find(request.params.id).id) };
    });

    app.delete<{ Params: { id: string } }>('/api/rooms/:id/metasala', async (request) => {
      requireWindow(request);
      metasalas.leave(rooms.find(request.params.id).id);
      return { status: null };
    });

    app.post<{ Params: { id: string }; Body: { name: string } | { voiceId: string } }>(
      '/api/rooms/:id/metasala/invitations',
      {
        schema: {
          body: {
            type: 'object',
            additionalProperties: false,
            oneOf: [{ required: ['name'] }, { required: ['voiceId'] }],
            properties: { name: { type: 'string', minLength: 1, maxLength: 80 }, voiceId: { type: 'string', minLength: 1, maxLength: 64 } },
          },
        },
      },
      async (request) => {
        requireWindow(request);
        return metasalas.invite(rooms.find(request.params.id).id, request.body);
      },
    );

    app.delete<{ Params: { id: string; voiceId: string } }>('/api/rooms/:id/metasala/voices/:voiceId', async (request) => {
      requireWindow(request);
      return { status: metasalas.removeVoice(rooms.find(request.params.id).id, request.params.voiceId) };
    });

    app.post<{ Params: { id: string }; Body: { code: string } }>(
      '/api/rooms/:id/metasala/join',
      { schema: { body: { type: 'object', required: ['code'], additionalProperties: false, properties: { code: { type: 'string', minLength: 1, maxLength: 2000 } } } } },
      async (request) => {
        requireWindow(request);
        return { status: await metasalas.join(rooms.find(request.params.id).id, request.body.code) };
      },
    );
  }

  app.post<{ Params: { id: string }; Body: { body?: string; request?: number; clientId: string } }>(
    '/api/rooms/:id/raises',
    {
      schema: {
        body: {
          type: 'object',
          required: ['clientId'],
          additionalProperties: false,
          anyOf: [{ required: ['body'] }, { required: ['request'] }],
          properties: {
            body: { type: 'string', maxLength: MAX_RAISE_CHARS },
            request: { type: 'integer', minimum: 1 },
            clientId: { type: 'string', minLength: 1, maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      requireWindow(request);
      const { event, created } = rooms.raise(request.params.id, request.body);
      return reply.code(created ? 201 : 200).send(event);
    },
  );

  app.delete<{ Params: { id: string; request: number } }>(
    '/api/rooms/:id/raises/:request',
    { schema: { params: { type: 'object', properties: { request: { type: 'integer', minimum: 1 } } } } },
    async (request) => {
      requireWindow(request);
      const { id } = rooms.find(request.params.id);
      rooms.declineRaise(id, request.params.request);
      return rooms.find(id);
    },
  );

  app.put<{ Params: { id: string }; Body: { agentId: string | null } }>(
    '/api/rooms/:id/spokesperson',
    { schema: { body: { type: 'object', required: ['agentId'], additionalProperties: false, properties: { agentId: { type: ['string', 'null'] } } } } },
    async (request) => {
      requireWindow(request);
      const { id } = rooms.find(request.params.id);
      rooms.setSpokesperson(id, request.body.agentId);
      return rooms.find(id);
    },
  );

  app.post<{ Params: { id: string }; Body: { seqs: number[] } }>(
    '/api/rooms/:id/asks/done',
    {
      schema: {
        body: {
          type: 'object',
          required: ['seqs'],
          properties: {
            seqs: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } },
          },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      rooms.closeAsks(id, request.body.seqs);
      return rooms.find(id);
    },
  );

  // En un contexto propio: el cuerpo binario de 5 MB vale solo para subir imágenes.
  await app.register(async (uploads) => {
    uploads.setErrorHandler((error: Error & { code?: string }, _request, reply) => {
      if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return reply.code(413).send(refusal(413, 'image_too_large').problem);
      throw error;
    });
    uploads.addContentTypeParser(
      ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/octet-stream'],
      { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES },
      (_request, body, done) => done(null, body),
    );
    uploads.post<{ Params: { id: string }; Body: Buffer }>(
      '/api/rooms/:id/attachments',
      { bodyLimit: MAX_IMAGE_BYTES },
      async (request, reply) => {
        const { id } = rooms.find(request.params.id);
        if (!Buffer.isBuffer(request.body)) throw refusal(415, 'image_not_file');
        return reply.code(201).send(rooms.attachments.store(id, HUMAN_ID, request.body));
      },
    );
  });

  app.get<{ Params: { id: string; attachmentId: string } }>(
    '/api/rooms/:id/attachments/:attachmentId',
    async (request, reply) => {
      const { id } = rooms.find(request.params.id);
      const { mime, data } = rooms.attachments.read(id, request.params.attachmentId);
      return reply
        .header('Content-Type', mime)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'")
        .header('Content-Disposition', 'inline')
        .header('Cache-Control', 'private, max-age=31536000, immutable')
        .send(Buffer.from(data));
    },
  );

  app.get<{ Params: { id: string } }>('/api/rooms/:id/alerts', async (request, reply) => {
    const { id } = rooms.find(request.params.id);
    const own = alertLevels && viaOf(request, windowKey) === 'window';
    return reply.header('Cache-Control', 'no-store').send({ level: own ? alertLevels.of(id) : null });
  });

  app.put<{ Params: { id: string }; Body: { level: AlertLevel } }>(
    '/api/rooms/:id/alerts',
    { schema: { body: { type: 'object', required: ['level'], additionalProperties: false, properties: { level: { enum: ALERT_LEVELS } } } } },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      if (!alertLevels || viaOf(request, windowKey) !== 'window') {
        throw refusal(403, 'alerts_app_only');
      }
      alertLevels.set(id, request.body.level);
      return { level: alertLevels.of(id) };
    },
  );

  app.get('/api/chats/options', async (request) => ({
    canLaunch: openChat !== undefined,
    canConnect: connections !== undefined && viaOf(request, windowKey) === 'window',
    mcpUrl: localMcpUrl ?? null,
  }));

  // Cualquier programa de la PC puede imitar un pedido de la interfaz: la configuración ajena solo se toca desde la ventana.
  const requireConnections = (request: FastifyRequest): Connections => {
    if (!connections || viaOf(request, windowKey) !== 'window') {
      throw refusal(403, 'connections_app_only');
    }
    return connections;
  };

  const adapterParams = { type: 'object', required: ['adapter'], properties: { adapter: { enum: ADAPTER_IDS } } };

  // De a un programa por pedido: si uno se cuelga, el otro se sigue pudiendo consultar.
  app.get<{ Params: { adapter: AdapterId } }>('/api/connections/:adapter', { schema: { params: adapterParams } }, async (request, reply) =>
    reply.header('Cache-Control', 'no-store').send(await requireConnections(request).read(request.params.adapter)),
  );

  app.post<{ Params: { adapter: AdapterId }; Body: { action: 'connect' | 'update' | 'remove'; seen?: string } }>(
    '/api/connections/:adapter',
    {
      schema: {
        params: adapterParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['action'],
          properties: { action: { enum: ['connect', 'update', 'remove'] }, seen: { type: 'string', pattern: '^[a-f0-9]{64}$' } },
        },
      },
    },
    async (request, reply) => {
      const service = requireConnections(request);
      const { action, seen } = request.body;
      const { adapter } = request.params;
      const state = await (action === 'connect' ? service.connect(adapter, seen) : service[action](adapter));
      return reply.header('Cache-Control', 'no-store').send(state);
    },
  );

  app.post<{ Params: { id: string }; Body: { clientId: string } }>(
    '/api/rooms/:id/invitations',
    { schema: { body: {
      type: 'object', additionalProperties: false, required: ['clientId'],
      properties: { clientId: { type: 'string', pattern: '^[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$' } },
    } } },
    async ({ params, body }, reply) => {
      const { id } = rooms.find(params.id);
      return reply.header('Cache-Control', 'no-store').send(invitations.create(id, body.clientId));
    },
  );

  app.get<{ Params: { id: string; clientId: string } }>(
    '/api/rooms/:id/invitations/:clientId',
    async ({ params }, reply) => {
      const room = rooms.find(params.id);
      const status = invitations.status(room.id, params.clientId);
      let result: InvitationStatus;
      if (status.agentId === null) result = { state: status.state, expiresAt: status.expiresAt };
      else {
        const agent = room.participants.find(({ id }) => id === status.agentId);
        result = {
          state: 'joined', expiresAt: status.expiresAt,
          agent: {
            id: status.agentId, name: agents.nameOf(status.agentId), present: agent !== undefined,
            waiting: agent?.presence?.waiting ?? false, lastContactAt: agent?.presence?.lastContactAt ?? null,
          },
        };
      }
      return reply.header('Cache-Control', 'no-store').send(result);
    },
  );

  app.post<{ Params: { id: string }; Body: { adapter: AdapterId; clientId: string; invitation?: string; launchId?: string } }>(
    '/api/rooms/:id/chats',
    { schema: { body: {
      type: 'object', additionalProperties: false, required: ['adapter', 'clientId'],
      properties: {
        adapter: { enum: ADAPTER_IDS },
        clientId: { type: 'string', pattern: '^[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$' },
        invitation: { type: 'string', pattern: '^[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$' },
        launchId: { type: 'string', pattern: '^[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$' },
      },
    } } },
    async (request, reply) => {
      if (!openChat) throw refusal(409, 'chat_app_only');
      const { id } = rooms.find(request.params.id);
      const { adapter, clientId, invitation, launchId } = request.body;
      const beforeLaunch = () => {
        rooms.requireActive(id);
        invitations.requireOpening(id, clientId, invitation);
      };
      beforeLaunch();
      return reply.code(202).send(await openChat(adapter, id, launchId ?? clientId, invitation, beforeLaunch));
    },
  );

  // sin_modelos: la bienvenida solo necesita saber si está y si tiene sesión, y el catálogo de Codex puede tardar.
  app.get<{ Querystring: { sin_modelos?: string } }>('/api/adapters', async (request) => {
    const withModels = request.query.sin_modelos === undefined;
    const sent = (state: AdapterState): AdapterStatus => (state.ok ? state : { ...state, problem: state.problem.problem });
    return Object.fromEntries(
      await Promise.all(ADAPTER_IDS.map(async (id) => [id, sent(await moderator.describeAdapter(id, withModels))] as const)),
    );
  });

  app.post<{ Params: { id: string }; Body: { name: string; adapter: AdapterId; model: string | null } }>(
    '/api/rooms/:id/agents',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name', 'adapter', 'model'],
          properties: {
            name: { type: 'string' },
            adapter: { enum: ADAPTER_IDS },
            model: { type: ['string', 'null'] },
          },
        },
      },
    },
    async (request) => {
      const { name, adapter, model } = request.body;
      if (model !== null && !isModelName(model)) throw refusal(400, 'model_invalid', { count: MAX_MODEL_CHARS });
      const { id, metasala } = rooms.find(request.params.id);
      if (metasala) throw refusal(409, 'metasala_entry');
      await moderator.requireAvailable(adapter);
      rooms.requireActive(id);
      rooms.join(id, agents.ensureManaged(name, adapter, model));
      return rooms.find(id);
    },
  );

  app.post<{ Params: { id: string } }>('/api/rooms/:id/stop', async (request) => {
    const { id, metasala } = rooms.find(request.params.id);
    if (metasala) throw refusal(409, 'metasala_no_stop');
    moderator.stop(id);
    return rooms.find(id);
  });

  app.post<{ Params: { id: string } }>('/api/rooms/:id/pause', async (request) => {
    const { id } = rooms.find(request.params.id);
    rooms.setPaused(id, true);
    return rooms.find(id);
  });

  app.post<{ Params: { id: string } }>('/api/rooms/:id/resume', async (request) => {
    const { id } = rooms.find(request.params.id);
    moderator.resume(id);
    return rooms.find(id);
  });

  app.post<{ Params: { id: string; turnId: string } }>('/api/rooms/:id/turns/:turnId/cut', async (request) => {
    const { id } = rooms.find(request.params.id);
    moderator.cutTurn(id, request.params.turnId);
    return rooms.find(id);
  });

  app.post<{ Params: { id: string; turnId: string } }>('/api/rooms/:id/turns/:turnId/retry', async (request) => {
    const { id } = rooms.find(request.params.id);
    rooms.retryTurn(id, request.params.turnId);
    return rooms.find(id);
  });

  app.patch<{ Params: { id: string; agentId: string }; Body: { muted?: boolean; role?: string | null; readsRepo?: boolean } }>(
    '/api/rooms/:id/agents/:agentId',
    {
      schema: {
        body: {
          type: 'object',
          anyOf: [{ required: ['muted'] }, { required: ['role'] }, { required: ['readsRepo'] }],
          properties: {
            muted: { type: 'boolean' },
            readsRepo: { type: 'boolean' },
            role: { type: ['string', 'null'], maxLength: MAX_ROLE_CHARS },
          },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      const { agentId } = request.params;
      const { muted, role, readsRepo } = request.body;
      if (role !== undefined) rooms.setRole(id, agentId, role?.trim() || null);
      if (muted !== undefined) moderator.setMuted(id, agentId, muted);
      if (readsRepo !== undefined) rooms.setReadsRepo(id, agentId, readsRepo);
      return rooms.find(id);
    },
  );

  app.delete<{ Params: { id: string; agentId: string } }>('/api/rooms/:id/agents/:agentId', async (request) => {
    const { id, metasala, participants } = rooms.find(request.params.id);
    if (metasala) throw refusal(409, 'metasala_rooms_removal');
    // Quitar al participante de la mesa es salir de ella.
    if (participants.some((agent) => agent.id === request.params.agentId && agent.convenes)) requireWindow(request);
    moderator.removeAgent(id, request.params.agentId);
    return rooms.find(id);
  });

  app.patch<{ Params: { id: string }; Body: Partial<RoomRules> }>(
    '/api/rooms/:id/rules',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            responders: { enum: ['mentioned', 'all'] },
            maxAgentMessagesPerRound: { type: 'integer', minimum: 1, maximum: MAX_MESSAGES_PER_ROUND },
            unlimited: { type: 'boolean' },
            metasalaLiftsLimit: { type: 'boolean' },
          },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      moderator.setRules(id, request.body, viaOf(request, windowKey));
      return rooms.find(id);
    },
  );

  app.put<{ Params: { id: string }; Body: { path: string | null } }>(
    '/api/rooms/:id/repo',
    {
      schema: {
        body: {
          type: 'object',
          required: ['path'],
          properties: { path: { type: ['string', 'null'], maxLength: 1_000 } },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      const { path } = request.body;
      // "Copiar como ruta de acceso", del Explorador, agrega comillas.
      const folder = path === null ? null : await requireGitFolder(path.trim().replace(/^"(.*)"$/, '$1'));
      rooms.requireActive(id);
      moderator.setRepo(id, folder);
      return rooms.find(id);
    },
  );

  app.put<{ Params: { id: string }; Body: { agentId: string | null } }>(
    '/api/rooms/:id/repo/editor',
    {
      schema: {
        body: { type: 'object', required: ['agentId'], properties: { agentId: { type: ['string', 'null'] } } },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      moderator.setEditor(id, request.body.agentId);
      return rooms.find(id);
    },
  );

  app.post<{ Params: { id: string }; Body: { command: string; token: string } }>(
    '/api/rooms/:id/runs',
    {
      schema: {
        body: {
          type: 'object',
          required: ['command', 'token'],
          properties: { command: { type: 'string' }, token: { type: 'string' } },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      runs.startOwn(id, request.body.command, request.body.token);
      return rooms.find(id);
    },
  );

  app.post<{ Params: { id: string; runId: string }; Body: { token: string } }>(
    '/api/rooms/:id/runs/:runId/approve',
    { schema: { body: { type: 'object', required: ['token'], properties: { token: { type: 'string' } } } } },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      runs.approve(id, request.params.runId, request.body.token);
      return rooms.find(id);
    },
  );

  for (const action of ['reject', 'cut'] as const) {
    app.post<{ Params: { id: string; runId: string } }>(`/api/rooms/:id/runs/:runId/${action}`, async (request) => {
      const { id } = rooms.find(request.params.id);
      runs[action](id, request.params.runId);
      return rooms.find(id);
    });
  }

  app.get<{ Params: { id: string; runId: string } }>('/api/rooms/:id/runs/:runId/output', async (request) => ({
    output: runs.output(rooms.find(request.params.id).id, request.params.runId),
  }));

  app.get<{ Params: { id: string } }>('/api/rooms/:id/changes', async (request) =>
    changes.view(rooms.find(request.params.id).id),
  );

  app.post<{ Params: { id: string }; Body: { token: string } }>(
    '/api/rooms/:id/changes/apply',
    { schema: { body: { type: 'object', required: ['token'], properties: { token: { type: 'string' } } } } },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      changes.apply(id, request.body.token);
      return changes.view(id);
    },
  );

  app.post<{ Params: { id: string }; Body: { token: string; message: string; head: string } }>(
    '/api/rooms/:id/changes/commit',
    {
      schema: {
        body: {
          type: 'object',
          required: ['token', 'message', 'head'],
          properties: { token: { type: 'string' }, message: { type: 'string' }, head: { type: 'string' } },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      changes.commit(id, request.body.token, request.body.message, request.body.head);
      return changes.view(id);
    },
  );

  app.post<{ Params: { id: string }; Body: { token: string; path?: string } }>(
    '/api/rooms/:id/changes/discard',
    {
      schema: {
        body: {
          type: 'object',
          required: ['token'],
          properties: { token: { type: 'string' }, path: { type: 'string' } },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      changes.discard(id, request.body.token, request.body.path);
      return changes.view(id);
    },
  );

  app.post('/api/pick-folder', async () => {
    if (!pickFolder) throw refusal(404, 'picker_app_only');
    return { path: await pickFolder() };
  });

  app.get<{ Params: { id: string } }>('/api/rooms/:id/document', async (request) =>
    documents.view(rooms.find(request.params.id).id),
  );

  app.get<{ Params: { id: string }; Querystring: { before?: number } }>(
    '/api/rooms/:id/document/versions',
    { schema: { querystring: { type: 'object', properties: { before: { type: 'integer', minimum: 1 } } } } },
    async (request) => documents.history(rooms.find(request.params.id).id, request.query.before),
  );

  app.get<{ Params: { id: string; version: number } }>(
    '/api/rooms/:id/document/versions/:version',
    {
      schema: {
        params: { type: 'object', properties: { id: { type: 'string' }, version: { type: 'integer', minimum: 1 } } },
      },
    },
    async (request) => documents.comparison(rooms.find(request.params.id).id, request.params.version),
  );

  app.put<{ Params: { id: string }; Body: { content: string; baseVersion: number } }>(
    '/api/rooms/:id/document',
    {
      schema: {
        body: {
          type: 'object',
          required: ['content', 'baseVersion'],
          properties: { content: { type: 'string' }, baseVersion: { type: 'integer' } },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      documents.save(id, request.body.content, request.body.baseVersion);
      return documents.view(id);
    },
  );

  app.post<{ Params: { id: string }; Body: { version: number; baseVersion: number } }>(
    '/api/rooms/:id/document/restore',
    {
      schema: {
        body: {
          type: 'object',
          required: ['version', 'baseVersion'],
          properties: { version: { type: 'integer', minimum: 0 }, baseVersion: { type: 'integer' } },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      documents.restore(id, request.body.version, request.body.baseVersion);
      return documents.view(id);
    },
  );

  app.post<{ Params: { id: string }; Body: { fingerprint: string; baseVersion: number } }>(
    '/api/rooms/:id/document/file/import',
    {
      schema: {
        body: {
          type: 'object',
          required: ['fingerprint', 'baseVersion'],
          properties: { fingerprint: { type: 'string' }, baseVersion: { type: 'integer' } },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      documents.importFile(id, request.body.baseVersion, request.body.fingerprint);
      return documents.view(id);
    },
  );

  app.post<{ Params: { id: string }; Body: { fingerprint: string } }>(
    '/api/rooms/:id/document/file/discard',
    {
      schema: {
        body: { type: 'object', required: ['fingerprint'], properties: { fingerprint: { type: 'string' } } },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      documents.discardFile(id, request.body.fingerprint);
      return documents.view(id);
    },
  );

  app.post<{ Params: { id: string }; Body: { backups: DocumentBackup[] } }>(
    '/api/rooms/:id/document/backups/delete',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['backups'],
          properties: {
            backups: {
              type: 'array',
              minItems: 1,
              maxItems: 1000,
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['name', 'bytes', 'modifiedAt'],
                properties: {
                  name: { type: 'string', maxLength: 200 },
                  bytes: { type: 'integer', minimum: 0 },
                  modifiedAt: { type: 'string', maxLength: 40 },
                },
              },
            },
          },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      documents.deleteBackups(id, request.body.backups);
      return documents.view(id);
    },
  );

  app.get('/ws', { websocket: true }, (socket) => {
    let subscribedRoom: string | null = null;
    const send = (message: ServerMessage) => socket.send(JSON.stringify(message));

    const unsubscribe = rooms.subscribe((notice) => {
      if (notice.type === 'room') send(notice);
      else if (notice.event.roomId === subscribedRoom) {
        send({ type: 'events', roomId: subscribedRoom, events: [notice.event] });
      }
    });

    socket.on('message', (raw) => {
      const message = parseClientMessage(raw.toString());
      if (!message) return send({ type: 'error', message: 'Mensaje no válido.' });
      try {
        // Sin await entre la lectura y la suscripción: si no, se pierden los eventos del medio.
        const events = rooms.eventsSince(message.roomId, message.since);
        subscribedRoom = message.roomId;
        send({ type: 'events', roomId: message.roomId, events });
      } catch (error) {
        const expected = error instanceof RequestError;
        if (!expected) console.error(error);
        send({
          type: 'error',
          message: expected ? error.message : 'No se pudo leer la sala.',
        });
      }
    });
    socket.on('error', (error) => console.error('Error de WebSocket:', error));
    socket.on('close', unsubscribe);
  });

  const repos = new Repos(rooms, changes);
  const mcp = createMcpEndpoint({ agents, rooms, documents, repos, editor: new RepoEditor(repos, changes), runs, invitations });
  app.addHook('preClose', async () => {
    await connections?.close();
    await moderator.close();
    await runs.close();
    await mcp.close();
    documents.close();
  });
  routeMcp(app, mcp, (authorization) => {
    if (authorization === undefined) return { token: null };
    const token = bearerToken(authorization);
    if (!token) return null;
    const turn = moderator.turnByToken(token);
    if (turn) return { turn };
    return agents.idByToken(token) ? { token } : null;
  });

  if (webDir && existsSync(webDir)) await app.register(fastifyStatic, { root: webDir });

  return app;
}
