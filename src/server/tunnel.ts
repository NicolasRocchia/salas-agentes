import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { Resolver } from 'node:dns/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { HOST } from '../shared/network.ts';
import { refusal, type RequestError } from './errors.ts';

export interface TunnelState {
  url: string | null;
  // Es también el rechazo que recibe quien quiere invitar mientras dure.
  problem: RequestError | null;
}

export interface Outlet {
  readonly state: TunnelState;
  start(): void;
  stop(): void | Promise<void>;
}

interface TunnelOptions {
  port: number;
  command?: string;
  // El encabezado Host tiene que ser el local: la entrada remota rechaza cualquier otro.
  args?: (origin: string, host: string) => string[];
  retryMs?: number;
  published?: (url: string, signal: AbortSignal) => Promise<void>;
  // Antes de abrir el primero: cierra los que hayan quedado de una vez que la app se cortó sin poder cerrarlos.
  reap?: () => Promise<void>;
}

const ADDRESS = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
const DNS_SERVERS = ['1.1.1.1', '8.8.8.8'];
const DNS_EVERY_MS = 2000;
const DNS_GIVE_UP_MS = 45_000;
const STOP_WAIT_MS = 3000;

// cloudflared imprime la dirección antes de que exista. Quien la pide antes de tiempo se queda con un «no existe» guardado por su sistema,
// así que se consulta sin pasar por el sistema y recién después se la da por lista. Si la red no deja consultar, se da por buena igual.
async function inDns(url: string, signal: AbortSignal): Promise<void> {
  const resolver = new Resolver({ timeout: 1500, tries: 1 });
  resolver.setServers(DNS_SERVERS);
  const { hostname } = new URL(url);
  const deadline = Date.now() + DNS_GIVE_UP_MS;
  while (Date.now() < deadline) {
    if (await resolver.resolve4(hostname).then((found) => found.length > 0, () => false)) return;
    await sleep(DNS_EVERY_MS, undefined, { signal });
  }
}

const REAP_TIMEOUT_MS = 15_000;
const REAP = `Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" | Where-Object { $_.ExecutablePath -eq $env:SALAS_CLOUDFLARED } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;

// Por la ruta del programa y no por un número de proceso guardado: Windows reutiliza los números, y esa ruta es la copia que trae esta instalación.
export function stopLeftovers(command: string): Promise<void> {
  if (process.platform !== 'win32') return Promise.resolve();
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', REAP],
      { env: { ...process.env, SALAS_CLOUDFLARED: command }, windowsHide: true, timeout: REAP_TIMEOUT_MS },
      () => resolve(),
    );
  });
}

export class Tunnel implements Outlet {
  #options: Required<TunnelOptions>;
  #child: ChildProcess | null = null;
  #retry: NodeJS.Timeout | null = null;
  #wanted = false;
  #reaped: Promise<void> | null = null;
  #state: TunnelState = { url: null, problem: null };

  constructor(options: TunnelOptions) {
    this.#options = {
      command: 'cloudflared',
      args: (origin, host) => ['tunnel', '--url', origin, '--http-host-header', host],
      retryMs: 5000,
      published: inDns,
      reap: async () => {},
      ...options,
    };
  }

  get state(): TunnelState {
    return this.#state;
  }

  start(): void {
    if (this.#wanted) return;
    this.#wanted = true;
    void this.#begin();
  }

  async #begin(): Promise<void> {
    this.#reaped ??= this.#options.reap().catch(() => {});
    await this.#reaped;
    if (this.#wanted && !this.#child && !this.#retry) this.#open();
  }

  async stop(): Promise<void> {
    this.#wanted = false;
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
    const child = this.#child;
    this.#child = null;
    this.#state = { url: null, problem: null };
    if (!child || child.exitCode !== null || child.pid === undefined) return;
    const exited = once(child, 'exit').catch(() => {});
    child.kill();
    await Promise.race([exited, sleep(STOP_WAIT_MS, undefined, { ref: false })]);
  }

  #open(): void {
    const { command, args, port, retryMs, published } = this.#options;
    const gone = new AbortController();
    const host = `${HOST}:${port}`;
    const child = spawn(command, args(`http://${host}`, host), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.#child = child;
    let output = '';
    let found = false;
    const read = (chunk: Buffer) => {
      if (this.#child !== child || found) return;
      output = (output + chunk.toString()).slice(-4000);
      const url = ADDRESS.exec(output)?.[0];
      if (!url) return;
      found = true;
      void published(url, gone.signal).then(
        () => {
          if (this.#child === child) this.#state = { url, problem: null };
        },
        () => {},
      );
    };
    child.stdout!.on('data', read);
    child.stderr!.on('data', read);
    const closed = (problem: RequestError) => {
      gone.abort();
      if (this.#child !== child) return;
      this.#child = null;
      this.#state = { url: null, problem };
      if (this.#wanted) this.#retry = setTimeout(() => this.#open(), retryMs);
    };
    child.once('error', (error: NodeJS.ErrnoException) =>
      closed(error.code === 'ENOENT' ? refusal(409, 'metasala_outlet_missing') : refusal(409, 'metasala_outlet_failed', { detail: error.message })),
    );
    child.once('exit', () => closed(refusal(409, 'metasala_outlet_cut')));
  }
}
