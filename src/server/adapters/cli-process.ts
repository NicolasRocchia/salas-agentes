import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { TurnRequest, TurnResult } from './adapter.ts';

const DETECT_TIMEOUT_MS = 10_000;
const EXIT_GRACE_MS = 10_000;
const MAX_ERROR_CHARS = 500;

export const TOKEN_VARIABLE = 'SALAS_TOKEN';

export interface Program {
  command: string;
  prefix: string[];
}

export type Message = Record<string, any>;

export class CliProcess {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #signal: AbortSignal;
  readonly #closed: Promise<number | null>;
  readonly #kill = () => void this.#child.kill();
  #stderr = '';
  #failedToStart = false;
  #grace: NodeJS.Timeout | undefined;

  constructor({ command, prefix }: Program, args: string[], request: TurnRequest, signal: AbortSignal) {
    this.#child = spawn(command, [...prefix, ...args], {
      cwd: request.workdir,
      env: { ...process.env, [TOKEN_VARIABLE]: request.token },
      windowsHide: true,
    });
    this.#closed = new Promise((resolve) => this.#child.once('close', resolve));
    this.#child.on('error', () => (this.#failedToStart = true));
    this.#child.stdin.on('error', () => {});
    this.#child.stderr.on('data', (chunk) => (this.#stderr = (this.#stderr + chunk).slice(-MAX_ERROR_CHARS)));
    this.#signal = signal;
    signal.addEventListener('abort', this.#kill);
    if (signal.aborted) this.#kill();
  }

  get stdin() {
    return this.#child.stdin;
  }

  async *messages(): AsyncGenerator<Message | null> {
    for await (const line of createInterface({ input: this.#child.stdout })) {
      try {
        yield JSON.parse(line);
      } catch {
        yield null;
      }
    }
  }

  // El turno ya terminó: el proceso tiene un plazo para salir solo.
  expectExit(): void {
    this.#child.stdin.end();
    this.#grace ??= setTimeout(this.#kill, EXIT_GRACE_MS);
  }

  async exit(): Promise<{ exitCode: number | null; stderr: string; failedToStart: boolean }> {
    const exitCode = await this.#closed;
    return { exitCode, stderr: this.#stderr.trim(), failedToStart: this.#failedToStart };
  }

  dispose(): void {
    clearTimeout(this.#grace);
    this.#signal.removeEventListener('abort', this.#kill);
    this.#kill();
  }
}

export function cleanResult(result: TurnResult, token: string): TurnResult {
  if (!result.error) return result;
  return { ...result, error: result.error.replaceAll(token, '•••').slice(0, MAX_ERROR_CHARS) };
}

export async function readVersion({ command, prefix }: Program): Promise<string> {
  const options = { timeout: DETECT_TIMEOUT_MS, windowsHide: true };
  const { stdout } = await promisify(execFile)(command, [...prefix, '--version'], options);
  return stdout.trim();
}

export function isAtLeast(version: string, minimum: string): boolean {
  const [parts, limits] = [version, minimum].map((text) => text.split('.').map(Number));
  for (const [index, limit] of limits!.entries()) {
    if (parts![index] !== limit) return parts![index]! > limit;
  }
  return true;
}
