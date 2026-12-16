import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ClientMessage, ServerMessage } from '../shared/types.ts';
import { HUMAN_ID } from './db.ts';
import { ClientIdConflictError, RoomNotFoundError, type Rooms } from './rooms.ts';

interface AppOptions {
  rooms: Rooms;
  allowedHosts: string[];
  webDir?: string;
}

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

export async function createApp({ rooms, allowedHosts, webDir }: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ forceCloseConnections: true });
  const hosts = new Set(allowedHosts);
  const origins = new Set(allowedHosts.map((host) => `http://${host}`));

  // Va antes del control de origen: el plugin solo cierra los sockets rechazados si su hook corrió primero.
  await app.register(fastifyWebsocket);

  app.addHook('onRequest', async (request, reply) => {
    const { host, origin, upgrade } = request.headers;
    const needsOrigin = !READ_METHODS.has(request.method) || upgrade !== undefined;
    const originAllowed = origin === undefined ? !needsOrigin : origins.has(origin);
    if (!host || !hosts.has(host) || !originAllowed) {
      return reply.code(403).send({ message: 'Origen no permitido.' });
    }
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    if (error instanceof RoomNotFoundError) return reply.code(404).send({ message: error.message });
    if (error instanceof ClientIdConflictError) return reply.code(409).send({ message: error.message });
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
        if (!(error instanceof RoomNotFoundError)) console.error(error);
        send({
          type: 'error',
          message: error instanceof RoomNotFoundError ? error.message : 'No se pudo leer la sala.',
        });
      }
    });
    socket.on('error', (error) => console.error('Error de WebSocket:', error));
    socket.on('close', unsubscribe);
  });

  if (webDir && existsSync(webDir)) await app.register(fastifyStatic, { root: webDir });

  return app;
}
