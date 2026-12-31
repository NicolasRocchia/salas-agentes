import { execFile } from 'node:child_process';
import { globSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const POWERSHELL_TIMEOUT_MS = 5_000;
const FRESH_MS = 3_000;
const READ_USER_PATH =
  "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path', 'User')";

// Una ruta relativa dependería de la carpeta actual y podría ejecutar un programa ajeno.
const splitPath = (path = '') =>
  path.split(delimiter).map((dir) => dir.trim().replace(/^"(.*)"$/, '$1')).filter(isAbsolute);

async function readUserPath(): Promise<string> {
  if (process.platform !== 'win32') return '';
  try {
    const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const { stdout } = await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command', READ_USER_PATH], {
      encoding: 'utf8',
      timeout: POWERSHELL_TIMEOUT_MS,
      windowsHide: true,
    });
    return stdout.replace(/^\uFEFF/, '').trim();
  } catch {
    return '';
  }
}

let userPath = '';
let readAt = Number.NEGATIVE_INFINITY;
let reading: Promise<void> | null = null;

// El acceso directo puede abrir la app sin el PATH de usuario, y un programa recién instalado solo figura en el que guardó Windows.
function refreshUserPath(): Promise<void> {
  if (Date.now() - readAt < FRESH_MS) return Promise.resolve();
  reading ??= readUserPath().then((path) => {
    userPath = path;
    readAt = Date.now();
    reading = null;
  });
  return reading;
}

// Las apps de escritorio traen su propio CLI y no lo suman al PATH. La de Claude guarda uno por versión: primero el más nuevo.
export function macAppDirs(home = homedir()): string[] {
  const versions = join(home, 'Library', 'Application Support', 'Claude', 'claude-code');
  const claude = globSync('*/*/claude.app/Contents/MacOS', { cwd: versions })
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map((dir) => join(versions, dir));
  return ['/opt/homebrew/bin', '/usr/local/bin', ...claude, '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin'];
}

export function* programDirs(): Generator<string> {
  yield* splitPath(process.env.PATH);
  yield join(homedir(), '.local', 'bin');
  if (process.env.APPDATA) yield join(process.env.APPDATA, 'npm');
  if (process.platform === 'darwin') yield* macAppDirs();
}

export async function allProgramDirs(): Promise<string[]> {
  await refreshUserPath();
  return [...new Set([...programDirs(), ...splitPath(userPath)])];
}

export async function locate<T>(find: (dirs: Iterable<string>) => T | null): Promise<T | null> {
  const found = find(programDirs());
  if (found) return found;
  await refreshUserPath();
  return find(splitPath(userPath));
}
