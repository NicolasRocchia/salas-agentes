import type { FastifyInstance } from 'fastify';
import { refusal } from './errors.ts';
import type { Caller, createMcpEndpoint } from './mcp.ts';

declare module 'fastify' {
  interface FastifyRequest {
    caller: Caller | null;
  }
}

export const MCP_PATH = '/mcp';

export function bearerToken(authorization: string | undefined): string | null {
  return /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1] ?? null;
}

export function routeMcp(
  app: FastifyInstance,
  mcp: ReturnType<typeof createMcpEndpoint>,
  identify: (authorization: string | undefined) => Caller | null,
): void {
  app.decorateRequest('caller', null);
  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: MCP_PATH,
    onRequest: async (request, reply) => {
      request.caller = identify(request.headers.authorization);
      if (!request.caller) return reply.code(401).send(refusal(401, 'token_invalid').problem);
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
}
