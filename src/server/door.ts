import { once } from 'node:events';
import { createServer } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { refusal, type RequestError } from './errors.ts';
import { LINE_HOST } from './line.ts';
import { createRemoteApp, type RemoteOptions } from './remote.ts';
import type { Outlet, TunnelState } from './tunnel.ts';

const HOST = '127.0.0.1';
// Lo que una voz manda cabe de sobra: el resto se corta antes de leerlo.
const BODY_LIMIT_BYTES = 262_144;
// Entre todas las voces. Cada una deja una espera abierta, así que el tope de pedidos a la vez acota también cuántas salas entran.
const LIMITS = { perMinute: 1200, atOnce: 64 };

async function freePort(): Promise<number> {
  const server = createServer().listen(0, HOST);
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, 'close');
  return port;
}

interface DoorOptions {
  remote: Omit<RemoteOptions, 'allowedHosts' | 'only' | 'limits' | 'bodyLimit'>;
  tunnel: (port: number) => Outlet;
  isVoice: (agentId: string) => boolean;
}

// Lo que sale a internet es una entrada propia, en un puerto que abre esta copia y que solo acepta a las voces de una mesa:
// ni la entrada remota general ni lo que otro programa tenga escuchando en un puerto fijo.
export class Door implements Outlet {
  #options: DoorOptions;
  #wanted = false;
  // Abrir y cerrar van de a uno: un cierre que termina tarde no puede llevarse puesta a la entrada que se abrió después.
  #settling: Promise<void> = Promise.resolve();
  #app: FastifyInstance | null = null;
  #tunnel: Outlet | null = null;
  #problem: RequestError | null = null;

  constructor(options: DoorOptions) {
    this.#options = options;
  }

  get state(): TunnelState {
    return this.#tunnel?.state ?? { url: null, problem: this.#problem };
  }

  // Si la apertura anterior falló, pedirla de nuevo la reintenta.
  start(): void {
    if (this.#wanted && !this.#problem) return;
    this.#wanted = true;
    this.#problem = null;
    void this.#settle();
  }

  stop(): Promise<void> {
    this.#wanted = false;
    return this.#settle();
  }

  #settle(): Promise<void> {
    // Un paso que falla no traba la fila: el que sigue se ejecuta igual.
    this.#settling = this.#settling
      .then(() => (this.#wanted ? this.#open() : this.#close()))
      .catch((error) => console.error('Falló la entrada para otras salas:', error));
    return this.#settling;
  }

  async #open(): Promise<void> {
    if (this.#app) return;
    let app: FastifyInstance | null = null;
    try {
      const port = await freePort();
      app = createRemoteApp({ ...this.#options.remote, allowedHosts: [`${HOST}:${port}`, LINE_HOST], only: this.#options.isVoice, limits: LIMITS, bodyLimit: BODY_LIMIT_BYTES });
      await app.listen({ host: HOST, port });
      const tunnel = this.#options.tunnel(port);
      tunnel.start();
      this.#app = app;
      this.#tunnel = tunnel;
    } catch (error) {
      await app?.close().catch(() => {});
      this.#problem = refusal(409, 'metasala_door_failed', { detail: (error as Error).message });
    }
  }

  async #close(): Promise<void> {
    const app = this.#app;
    const tunnel = this.#tunnel;
    this.#app = null;
    this.#tunnel = null;
    try {
      await tunnel?.stop();
    } finally {
      await app?.close();
    }
  }
}
