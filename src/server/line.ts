import { request } from 'node:http';
import { connect as connectLocal } from 'node:net';
import { Duplex, pipeline } from 'node:stream';
import { Endpoint, EndpointAddr, EndpointId, type BiStream, type Connection, type RecvStream, type SendStream } from '@number0/iroh';
import { HOST } from '../shared/network.ts';
import type { Outlet, TunnelState } from './tunnel.ts';

export const LINE_SCHEME = 'iroh:';
// La entrada acepta solo los nombres que espera, y por acá el pedido no llega a ninguna dirección con nombre.
export const LINE_HOST = 'mesa.invalid';
const ALPN = new Uint8Array(Buffer.from('salas/mesa/1'));
const CHUNK_BYTES = 65_536;
const ONLY_HERE = ['127.0.0.1:0', '[::1]:0'];
// Un intento hecho con la otra PC apagada no se entera de que volvió: se suma otro cada tanto y vale el primero que llegue.
const DIAL_EVERY_MS = 4000;
const DIAL_GIVE_UP_MS = 28_000;

const lineId = (address: string): string => address.slice(LINE_SCHEME.length);
export const isLineAddress = (address: string): boolean => address.startsWith(LINE_SCHEME) && /^[0-9a-f]{64}$/.test(lineId(address));

class Wire extends Duplex {
  #send: SendStream;
  #recv: RecvStream;
  #finished = false;

  constructor({ send, recv }: BiStream) {
    super();
    this.#send = send;
    this.#recv = recv;
  }

  override _read(): void {
    this.#recv.read(CHUNK_BYTES).then(
      (chunk) => this.push(chunk.length > 0 ? Buffer.from(chunk) : null),
      (error: Error) => this.destroy(error),
    );
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error) => void): void {
    this.#send.writeAll(chunk).then(() => done(), done);
  }

  override _final(done: (error?: Error) => void): void {
    this.#finished = true;
    this.#send.finish().then(() => done(), done);
  }

  // Cortar se avisa solo por el lado que envía: el otro queda tomado por la lectura en curso hasta que la otra PC conteste.
  override _destroy(error: Error | null, done: (error: Error | null) => void): void {
    if (!this.#finished) void this.#send.reset(0n).catch(() => {});
    done(error);
  }
}

export interface LinePath {
  direct: boolean;
  rttMs: number;
}

interface LineOptions {
  secretKey: Uint8Array;
  // Sin escuchar en la red, la otra PC no llega a saber la dirección IP de esta: todo pasa, cifrado, por un servidor intermedio.
  hidden?: boolean;
}

export class Line {
  #options: LineOptions;
  #endpoint: Promise<Endpoint> | null = null;
  #port: number | null = null;
  #dialed = new Map<string, Promise<Connection>>();
  #accepted = new Set<Connection>();

  constructor(options: LineOptions) {
    this.#options = options;
  }

  endpoint(): Promise<Endpoint> {
    this.#endpoint ??= this.#bind();
    return this.#endpoint;
  }

  async #bind(): Promise<Endpoint> {
    const { secretKey, hidden } = this.#options;
    const builder = Endpoint.builder();
    builder.applyN0();
    builder.secretKey(secretKey);
    builder.alpns([ALPN]);
    if (hidden) for (const address of ONLY_HERE) builder.bindAddr(address);
    const endpoint = await builder.bind();
    void this.#acceptAll(endpoint);
    return endpoint;
  }

  outlet(port: number): Outlet {
    let state: TunnelState = { url: null, problem: null };
    return {
      get state() {
        return state;
      },
      start: () => {
        this.#port = port;
        void this.endpoint().then((endpoint) => {
          if (this.#port === port) state = { url: `${LINE_SCHEME}${endpoint.id().toString()}`, problem: null };
        });
      },
      stop: () => {
        this.#port = null;
        state = { url: null, problem: null };
        for (const connection of this.#accepted) connection.close(0n, new Uint8Array());
      },
    };
  }

  async open(address: string): Promise<Duplex> {
    return new Wire(await (await this.#dial(lineId(address))).openBi());
  }

  async post(address: string, path: string, headers: Record<string, string>, body: string, signal: AbortSignal): Promise<{ status: number; body: AsyncIterable<Buffer> }> {
    return new Promise((resolve, reject) => {
      const aborted = () => reject(signal.reason as Error);
      signal.addEventListener('abort', aborted, { once: true });
      const call = request(
        {
          method: 'POST',
          path,
          signal,
          headers: { ...headers, Host: LINE_HOST, 'Content-Length': Buffer.byteLength(body) },
          createConnection: (_options, connected) => {
            this.open(address).then(
              (wire) => (signal.aborted ? wire.destroy() : connected(null, wire)),
              (error: Error) => connected(error, undefined as unknown as Duplex),
            );
            return undefined;
          },
        },
        (response) => resolve({ status: response.statusCode!, body: response }),
      );
      call.once('error', reject);
      call.end(body);
    });
  }

  path(address: string): Promise<LinePath | null> {
    const dialed = this.#dialed.get(lineId(address));
    return dialed ? dialed.then(pathOf, () => null) : Promise.resolve(null);
  }

  acceptedPaths(): (LinePath | null)[] {
    return [...this.#accepted].map(pathOf);
  }

  async close(): Promise<void> {
    this.#port = null;
    const endpoint = await this.#endpoint?.catch(() => null);
    this.#endpoint = null;
    await endpoint?.close();
  }

  #dial(id: string): Promise<Connection> {
    const known = this.#dialed.get(id);
    if (known) return known;
    const dialing = this.endpoint().then((endpoint) => reach(endpoint, id));
    this.#dialed.set(id, dialing);
    const forget = () => {
      if (this.#dialed.get(id) === dialing) this.#dialed.delete(id);
    };
    dialing.then((connection) => connection.closed().then(forget), forget);
    return dialing;
  }

  async #acceptAll(endpoint: Endpoint): Promise<void> {
    for (let incoming = await endpoint.acceptNext(); incoming; incoming = await endpoint.acceptNext()) {
      const port = this.#port;
      if (port === null) {
        void incoming.refuse().catch(() => {});
        continue;
      }
      incoming
        .accept()
        .then((accepting) => accepting.connect())
        .then((connection) => this.#serve(connection, port))
        .catch(() => {});
    }
  }

  async #serve(connection: Connection, port: number): Promise<void> {
    this.#accepted.add(connection);
    try {
      for (;;) {
        const wire = new Wire(await connection.acceptBi());
        pipeline(wire, connectLocal({ host: HOST, port }), wire, () => {});
      }
    } finally {
      this.#accepted.delete(connection);
    }
  }
}

function reach(endpoint: Endpoint, id: string): Promise<Connection> {
  const address = new EndpointAddr(EndpointId.fromString(id));
  return new Promise((resolve, reject) => {
    let reached = false;
    const settle = () => {
      reached = true;
      clearInterval(again);
      clearTimeout(enough);
    };
    const attempt = () =>
      void endpoint.connect(address, ALPN).then(
        (connection) => {
          if (reached) return connection.close(0n, new Uint8Array());
          settle();
          resolve(connection);
        },
        () => {},
      );
    const again = setInterval(attempt, DIAL_EVERY_MS);
    const enough = setTimeout(() => {
      settle();
      reject(new Error('La otra PC no contesta.'));
    }, DIAL_GIVE_UP_MS);
    attempt();
  });
}

function pathOf(connection: Connection): LinePath | null {
  const path = connection.paths().find(({ isSelected }) => isSelected);
  return path ? { direct: path.isIp, rttMs: path.rttMs } : null;
}
