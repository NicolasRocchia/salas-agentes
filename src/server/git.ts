import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { RequestError } from './errors.ts';

const GIT_TIMEOUT_MS = 5_000;
const MAX_LISTING_BYTES = 32 * 1024 * 1024;

const run = promisify(execFile);
let gitPath: string | undefined;

// Windows busca "git" primero en la carpeta de trabajo: un repo podría traer su propio git.exe.
function findGit(): string {
  gitPath ??= (process.env.PATH ?? '')
    .split(delimiter)
    .filter(isAbsolute)
    .map((dir) => join(dir, 'git.exe'))
    .find((path) => existsSync(path));
  if (!gitPath) throw new RequestError(409, 'No encontré Git. Instalalo y volvé a abrir la app.');
  return gitPath;
}

async function git(root: string, args: string[]): Promise<string> {
  const executable = findGit();
  const inherited = Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name));
  const { stdout } = await run(executable, ['-c', 'core.fsmonitor=false', '-C', root, ...args], {
    cwd: dirname(executable),
    env: { ...Object.fromEntries(inherited), GIT_OPTIONAL_LOCKS: '0' },
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: MAX_LISTING_BYTES,
    windowsHide: true,
  });
  return stdout;
}

export async function requireGitFolder(path: string): Promise<string> {
  if (!isAbsolute(path)) throw new RequestError(400, 'Escribí la ruta completa de la carpeta.');
  let root: string;
  try {
    root = await realpath(path);
    if (!(await stat(root)).isDirectory()) throw new Error('No es una carpeta.');
  } catch {
    throw new RequestError(400, 'No encontré esa carpeta.');
  }
  const inside = await git(root, ['rev-parse', '--is-inside-work-tree']).catch((error) => {
    if (error instanceof RequestError) throw error;
    if (/dubious ownership/.test(error.stderr)) {
      throw new RequestError(400, 'Git no confía en esa carpeta porque es de otro usuario de Windows.');
    }
    return '';
  });
  if (inside.trim() !== 'true') throw new RequestError(400, 'Esa carpeta no es un repo de Git.');
  return root;
}

export async function isIgnored(root: string, path: string): Promise<boolean> {
  try {
    await git(root, ['check-ignore', '-q', '--', `./${path}`]);
    return true;
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return false;
    if (error instanceof RequestError) throw error;
    throw new RequestError(409, 'No se guardó: Git no acepta esa ruta.');
  }
}

// En Windows, Git puede dejar un enlace simbólico como un archivo de texto con la ruta adentro.
export async function isLink(root: string, path: string): Promise<boolean> {
  return (await git(root, ['--literal-pathspecs', 'ls-files', '-s', '-z', '--', path])).startsWith('120000');
}

export async function listFiles(root: string): Promise<string[]> {
  try {
    const output = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    return [...new Set(output.split('\0').filter(Boolean))].sort();
  } catch (error) {
    if (error instanceof RequestError) throw error;
    console.error('No se pudo listar el repo:', error);
    throw new RequestError(409, 'No se pudo leer el repo. Puede que la carpeta ya no exista o que sea demasiado grande.');
  }
}
