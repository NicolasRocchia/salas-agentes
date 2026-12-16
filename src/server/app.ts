import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { ADAPTER_IDS, modelsOf, type AdapterId } from '../shared/adapters.ts';
import {
  MAX_MESSAGES_PER_ROUND,
  type ClientMessage,
  type RoomRules,
  type ServerMessage,
} from '../shared/types.ts';
import type { Agents } from './agents.ts';
import { HUMAN_ID } from './db.ts';
import { RequestError } from './errors.ts';
import { createMcpEndpoint, type Caller } from './mcp.ts';
import type { Moderator } from './moderator.ts';
import type { Rooms } from './rooms.ts';

declare module 'fastify' {
  interface FastifyRequest {
    caller: Caller | null;
  }
}

interface AppOptions {
  agents: Agents;
  rooms: Rooms;
  moderator: Moderator;
  allowedHosts: string[];
  webDir?: string;
}

const MCP_PATH = '/mcp';
const READ_METHODS = new Set(['GET', 'HEAD']);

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
  const { agents, rooms, moderator, allowedHosts, webDir } = options;
  const app = Fastify({ forceCloseConnections: true });
  const hosts = new Set(allowedHosts);
  const origins = new Set(allowedHosts.map((host) => `http://${host}`));

  // Va antes del control de origen: el plugin solo cierra los sockets rechazados si su hook corrió primero.
  await app.register(fastifyWebsocket);

  app.addHook('onRequest', async (request, reply) => {
    const { host, origin, upgrade } = request.headers;
    const isMcp = request.routeOptions.url === MCP_PATH;
    const needsOrigin = !isMcp && (!READ_METHODS.has(request.method) || upgrade !== undefined);
    const originAllowed = origin === undefined ? !needsOrigin : origins.has(origin);
    if (!host || !hosts.has(host) || !originAllowed) {
      return reply.code(403).send({ message: 'Origen no permitido.' });
    }
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ message: error.message });
    }
    console.error(error);
    return reply.code(500).send({ message: 'Error interno del servidor.' });
  });

  app.get('/api/rooms', async () => rooms.list());

  app.post<{ Body: { name: string } }>(
    '/api/rooms',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name'],
          properties: { name: { type: 'string', maxLength: 80, pattern: '\\S' } },
        },
      },
    },
    async (request, reply) => reply.code(201).send(rooms.create(request.body.name.trim())),
  );

  app.post<{ Params: { id: string }; Body: { body: string; clientId: string } }>(
    '/api/rooms/:id/messages',
    {
      schema: {
        body: {
          type: 'object',
          required: ['body', 'clientId'],
          properties: {
            body: { type: 'string', maxLength: 100_000, pattern: '\\S' },
            clientId: { type: 'string', minLength: 1, maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      const { event, created } = rooms.postMessage({
        roomId: request.params.id,
        author: HUMAN_ID,
        body: request.body.body,
        clientId: request.body.clientId,
      });
      return reply.code(created ? 201 : 200).send(event);
    },
  );

  app.post<{ Params: { id: string }; Body: { name: string; adapter: AdapterId; model: string } }>(
    '/api/rooms/:id/agents',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name', 'adapter', 'model'],
          properties: {
            name: { type: 'string' },
            adapter: { enum: ADAPTER_IDS },
            model: { type: 'string' },
          },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      const { name, adapter, model } = request.body;
      if (!Object.hasOwn(modelsOf(adapter), model)) throw new RequestError(400, 'Ese modelo no está disponible.');
      await moderator.requireAvailable(adapter);
      rooms.join(id, agents.ensureManaged(name, adapter, model));
      return rooms.find(id);
    },
  );

  app.post<{ Params: { id: string } }>('/api/rooms/:id/stop', async (request) => {
    const { id } = rooms.find(request.params.id);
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

  app.patch<{ Params: { id: string; agentId: string }; Body: { muted: boolean } }>(
    '/api/rooms/:id/agents/:agentId',
    {
      schema: {
        body: { type: 'object', required: ['muted'], properties: { muted: { type: 'boolean' } } },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      moderator.setMuted(id, request.params.agentId, request.body.muted);
      return rooms.find(id);
    },
  );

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
          },
        },
      },
    },
    async (request) => {
      const { id } = rooms.find(request.params.id);
      rooms.setRules(id, request.body);
      return rooms.find(id);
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

  const mcp = createMcpEndpoint(rooms);
  app.addHook('preClose', async () => {
    await moderator.close();
    await mcp.close();
  });
  app.decorateRequest('caller', null);
  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: MCP_PATH,
    onRequest: async (request, reply) => {
      const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
      const turn = token && moderator.turnByToken(token);
      const agentId = token && agents.idByToken(token);
      if (turn) request.caller = { turn };
      else if (agentId) request.caller = { agentId };
      else return reply.code(401).send({ message: 'Token no válido.' });
    },
    handler: async (request, reply) => {
      reply.hijack();
      try {
        await mcp.handle(request.raw, reply.raw, request.caller!, request.body);
      } catch (error) {
        console.error('Falló un pedido MCP:', error);
        reply.raw.destroy();
      }
    },
  });

  if (webDir && existsSync(webDir)) await app.register(fastifyStatic, { root: webDir });

  return app;
}
