import { execFile, spawn } from 'node:child_process';
import { delimiter, isAbsolute, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { wholeFrom, wholeWithin } from '../shared/formats.ts';
import { record } from './recordText.ts';

const HEAD_CHARS = 10_000;
const TAIL_CHARS = 90_000;
// El doble de lo que se muestra: así el medio se suelta cada tanto, y no con cada trozo que llega.
const KEPT_CHARS = 2 * (HEAD_CHARS + TAIL_CHARS);
// Un carácter visible más largo que esto puede quedar partido: la memoria no puede depender de lo que imprima el comando.
const LONGEST_WHOLE_CHARS = 1_000;
const DRAIN_MS = 1_000;

// Las claves que la persona tenga en sus variables no llegan al proceso.
const INHERITED = [
  'SystemRoot',
  'SystemDrive',
  'windir',
  'PATHEXT',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'ProgramW6432',
  'CommonProgramFiles',
  'USERPROFILE',
  'USERNAME',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'FNM_DIR',
  'NVM_HOME',
  'NVM_SYMLINK',
];

export interface CommandOptions {
  cwd: string;
  tempDir: string;
  signal: AbortSignal;
}

export interface CommandResult {
  exitCode: number | null;
  output: string;
}

const systemProgram = (name: string) => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name);

export function inheritedEnv(extra: string[] = []): NodeJS.ProcessEnv {
  const inherited = [...INHERITED, ...extra].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []));
  return {
    ...Object.fromEntries(inherited),
    PATH: (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter),
    ComSpec: systemProgram('cmd.exe'),
    // Sin esto, Windows buscaría npm.cmd primero en la carpeta del repo.
    NoDefaultCurrentDirectoryInExePath: '1',
  };
}

export function buildEnv(tempDir: string): NodeJS.ProcessEnv {
  return { ...inheritedEnv(), TEMP: tempDir, TMP: tempDir, CI: 'true', NO_COLOR: '1' };
}

export class CommandOutput {
  #head: string | undefined;
  #rest = '';
  #length = 0;

  add(chunk: string): void {
    this.#length += chunk.length;
    this.#rest += chunk;
    if (this.#rest.length > KEPT_CHARS) this.#dropMiddle();
  }

  // Lo que queda empieza donde empieza un carácter visible: desde ahí se sabe dónde empieza cada uno de los que siguen.
  #dropMiddle(): void {
    this.#head ??= wholeWithin(this.#rest, HEAD_CHARS);
    const spare = this.#rest.length - TAIL_CHARS;
    const whole = wholeWithin(this.#rest, spare).length;
    this.#rest = this.#rest.slice(Math.max(whole, spare - LONGEST_WHOLE_CHARS));
  }

  toString(): string {
    const text = this.#length > HEAD_CHARS + TAIL_CHARS ? this.#withGap() : this.#rest;
    return stripVTControlCharacters(text).replaceAll('\r\n', '\n').trimEnd();
  }

  #withGap(): string {
    const head = this.#head ?? wholeWithin(this.#rest, HEAD_CHARS);
    const tail = wholeFrom(this.#rest, this.#rest.length - TAIL_CHARS);
    const gap = record().run.gap({ count: this.#length - head.length - tail.length });
    return `${head}\n${gap}\n${tail}`;
  }
}

export function runCommand(command: string, options: CommandOptions): Promise<CommandResult> {
  const { cwd, tempDir, signal } = options;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    // Los programas de consola eligen su codificación según chcp. Los mensajes del propio cmd no cambian.
    const line = `${systemProgram('chcp.com')} 65001>nul & ${command}`;
    const child = spawn(systemProgram('cmd.exe'), ['/d', '/s', '/c', `"${line}"`], {
      cwd,
      env: buildEnv(tempDir),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    const output = new CommandOutput();
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (chunk) => output.add(chunk));

    const kill = () =>
      execFile(systemProgram('taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, (error) => {
        if (error) child.kill();
      });
    signal.addEventListener('abort', kill, { once: true });
    const release = () => signal.removeEventListener('abort', kill);

    child.once('error', (error) => {
      release();
      reject(error);
    });
    child.once('exit', (exitCode) => {
      release();
      const finish = () => {
        clearTimeout(drain);
        child.stdout.destroy();
        child.stderr.destroy();
        resolve({ exitCode, output: output.toString() });
      };
      // Un proceso que quedó suelto mantiene abierta la salida: no se lo espera.
      const drain = setTimeout(finish, DRAIN_MS);
      child.once('close', finish);
    });
  });
}
