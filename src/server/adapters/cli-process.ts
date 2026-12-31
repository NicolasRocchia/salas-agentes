import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { wholeFrom, wholeWithin } from '../../shared/formats.ts';
import { record } from '../recordText.ts';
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

export function describeStartProblem(error: NodeJS.ErrnoException, command: string, workdir: string): string {
  const told = record().program;
  if (!existsSync(workdir)) return told.noWorkdir({ folder: workdir });
  if (error.code === 'ENOENT') return told.missing({ command });
  return told.notOpened({ command, detail: error.code ?? error.message });
}

export class CliProcess {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #signal: AbortSignal;
  readonly #closed: Promise<number | null>;
  readonly #kill = () => void this.#child.kill();
  #stderr = '';
  #startProblem: string | null = null;
  #grace: NodeJS.Timeout | undefined;

  constructor({ command, prefix }: Program, args: string[], request: TurnRequest, signal: AbortSignal) {
    this.#child = spawn(command, [...prefix, ...args], {
      cwd: request.workdir,
      env: { ...process.env, [TOKEN_VARIABLE]: request.token },
      windowsHide: true,
    });
    this.#closed = new Promise((resolve) => this.#child.once('close', resolve));
    // 'error' también se emite si falla kill: solo cuenta si el proceso no llegó a existir.
    this.#child.on('error', (error) => {
      if (this.#child.pid === undefined) this.#startProblem = describeStartProblem(error, command, request.workdir);
    });
    this.#child.stdin.on('error', () => {});
    this.#child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      const said = this.#stderr + chunk;
      this.#stderr = wholeFrom(said, said.length - MAX_ERROR_CHARS);
    });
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

  async exit(): Promise<{ exitCode: number | null; stderr: string; startProblem: string | null }> {
    const exitCode = await this.#closed;
    return { exitCode, stderr: this.#stderr.trim(), startProblem: this.#startProblem };
  }

  dispose(): void {
    clearTimeout(this.#grace);
    this.#signal.removeEventListener('abort', this.#kill);
    this.#kill();
  }
}

export function cleanResult(result: TurnResult, token: string): TurnResult {
  const hide = (text: string) => text.replaceAll(token, '•••');
  return {
    ...result,
    ...(result.error && { error: wholeWithin(hide(result.error), MAX_ERROR_CHARS) }),
    ...(result.finalText && { finalText: hide(result.finalText) }),
  };
}

export async function readVersion({ command, prefix }: Program): Promise<string> {
  const options = { timeout: DETECT_TIMEOUT_MS, windowsHide: true };
  const { stdout } = await promisify(execFile)(command, [...prefix, '--version'], options);
  return stdout.trim();
}

// Salir con error es una respuesta válida acá: solo importa el código y lo que imprimió.
export async function askStatus({ command, prefix }: Program, args: string[]) {
  const options = { timeout: DETECT_TIMEOUT_MS, windowsHide: true };
  try {
    const { stdout } = await promisify(execFile)(command, [...prefix, ...args], options);
    return { exitCode: 0, stdout };
  } catch (error) {
    const { code, stdout } = error as { code?: unknown; stdout?: string };
    return { exitCode: typeof code === 'number' ? code : null, stdout: stdout ?? '' };
  }
}

export function isAtLeast(version: string, minimum: string): boolean {
  const [parts, limits] = [version, minimum].map((text) => text.split('.').map(Number));
  for (const [index, limit] of limits!.entries()) {
    if (parts![index] !== limit) return parts![index]! > limit;
  }
  return true;
}
