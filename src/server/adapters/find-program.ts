import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

const POWERSHELL_TIMEOUT_MS = 5_000;
const READ_USER_PATH =
  "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path', 'User')";

// Una ruta relativa dependería de la carpeta actual y podría ejecutar un programa ajeno.
const splitPath = (path = '') =>
  path.split(delimiter).map((dir) => dir.trim().replace(/^"(.*)"$/, '$1')).filter(isAbsolute);

// El acceso directo puede abrir la app sin el PATH de usuario: se lee el que guardó Windows.
function savedUserPath(): string {
  if (process.platform !== 'win32') return '';
  try {
    const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', READ_USER_PATH], {
      encoding: 'utf8',
      timeout: POWERSHELL_TIMEOUT_MS,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).replace(/^\uFEFF/, '').trim();
  } catch {
    return '';
  }
}

// Es un generador para consultar a Windows solo si el programa no apareció antes.
export function* programDirs(): Generator<string> {
  yield* splitPath(process.env.PATH);
  yield join(homedir(), '.local', 'bin');
  if (process.env.APPDATA) yield join(process.env.APPDATA, 'npm');
  yield* splitPath(savedUserPath());
}
