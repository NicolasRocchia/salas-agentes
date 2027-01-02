import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export type Role = 'anfitriona' | 'invitada';
export interface Said {
  at: number;
  role: Role;
  what: string;
  [more: string]: any;
}

const GIVE_UP_MS = 150_000;

export class Pc {
  log: Said[] = [];
  #child: ChildProcess | null = null;
  #listeners = new Set<() => void>();
  readonly role: Role;
  readonly env: Record<string, string>;
  readonly dir: string;
  readonly #tell: (said: Said) => void;

  constructor(role: Role, env: Record<string, string> = {}, dir = mkdtempSync(join(tmpdir(), `prueba-mesa-${role}-`)), tell: (said: Said) => void = () => {}) {
    this.role = role;
    this.env = env;
    this.dir = dir;
    this.#tell = tell;
  }

  open(): number {
    const child = spawn(process.execPath, [join(import.meta.dirname, 'pc.ts'), this.role, this.dir], { env: { ...process.env, ...this.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.#child = child;
    createInterface({ input: child.stdout! }).on('line', (text) => {
      if (!text.startsWith('{')) return console.log(this.role, text);
      const said = JSON.parse(text) as Said;
      this.log.push(said);
      this.#tell(said);
      for (const listener of this.#listeners) listener();
    });
    child.stderr!.on('data', (chunk) => process.stdout.write(`${this.role} (error) ${chunk}`));
    return Date.now();
  }

  order(text: string): void {
    this.#child!.stdin!.write(`${text}\n`);
  }

  // De golpe: sin despedirse de nadie, como si se cortara la luz.
  kill(): number {
    this.#child!.kill('SIGKILL');
    return Date.now();
  }

  async until(since: number, wanted: (said: Said) => boolean, limit = GIVE_UP_MS): Promise<Said | null> {
    const find = () => this.log.find((said) => said.at >= since && wanted(said));
    const deadline = Date.now() + limit;
    while (!find() && Date.now() < deadline) {
      await new Promise<void>((done) => {
        const wake = () => {
          clearTimeout(timer);
          this.#listeners.delete(wake);
          done();
        };
        const timer = setTimeout(wake, Math.max(1, deadline - Date.now()));
        this.#listeners.add(wake);
      });
    }
    return find() ?? null;
  }
}

export const arrived = ({ what }: Said) => what === 'llegó';
export const connected = ({ what, conectada }: Said) => what === 'estado' && conectada === true;
export const cut = ({ what, conectada }: Said) => what === 'estado' && conectada === false;
export const took = (from: number, said: Said | null) => (said ? `${((said.at - from) / 1000).toFixed(1)} s` : 'no pasó');
