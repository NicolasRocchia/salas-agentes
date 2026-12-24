import { execFile, spawn, type ChildProcess } from 'node:child_process';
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

const IS_WINDOWS = process.platform === 'win32';

export const SHELL_NAME = IS_WINDOWS ? 'cmd.exe' : 'sh';

// Las claves que la persona tenga en sus variables no llegan al proceso.
const INHERITED_UNIX = ['HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'FNM_DIR', 'NVM_DIR'];
const INHERITED_WINDOWS = [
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
  const inherited = [...(IS_WINDOWS ? INHERITED_WINDOWS : INHERITED_UNIX), ...extra].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []));
  return {
    ...Object.fromEntries(inherited),
    PATH: (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter),
    ...(IS_WINDOWS && {
      ComSpec: systemProgram('cmd.exe'),
      // Sin esto, Windows buscaría npm.cmd primero en la carpeta del repo.
      NoDefaultCurrentDirectoryInExePath: '1',
    }),
  };
}

export function buildEnv(tempDir: string): NodeJS.ProcessEnv {
  return { ...inheritedEnv(), TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir, CI: 'true', NO_COLOR: '1' };
}

function startShell(command: string, { cwd, tempDir }: CommandOptions) {
  const options = { cwd, env: buildEnv(tempDir), stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'] };
  // Con detached, el comando y lo que lance quedan en un grupo propio, que se puede cortar entero.
  if (!IS_WINDOWS) return spawn('/bin/sh', ['-c', command], { ...options, detached: true });
  // Los programas de consola eligen su codificación según chcp. Los mensajes del propio cmd no cambian.
  const line = `${systemProgram('chcp.com')} 65001>nul & ${command}`;
  return spawn(systemProgram('cmd.exe'), ['/d', '/s', '/c', `"${line}"`], {
    ...options,
    windowsHide: true,
    windowsVerbatimArguments: true,
  });
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (IS_WINDOWS) {
    execFile(systemProgram('taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, (error) => {
      if (error) child.kill();
    });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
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
  const { signal } = options;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = startShell(command, options);
    const output = new CommandOutput();
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (chunk) => output.add(chunk));

    const kill = () => killTree(child);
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
