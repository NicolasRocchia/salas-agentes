import { execFile, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { inheritedEnv } from './command.ts';
import { RequestError } from './errors.ts';

const GIT_TIMEOUT_MS = 5_000;
const COMMIT_TIMEOUT_MS = 60_000;
const MAX_LISTING_BYTES = 32 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 1_500;

// Lo que Git, la firma y los hooks necesitan para encontrar su configuración, sus claves y la identidad de la persona.
const FOR_COMMIT = [
  'HOME',
  'TEMP',
  'TMP',
  'TMPDIR',
  'GNUPGHOME',
  'SSH_AUTH_SOCK',
  'XDG_CONFIG_HOME',
  'EMAIL',
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL',
  'FNM_MULTISHELL_PATH',
];

const UNFINISHED: Record<string, string> = {
  MERGE_HEAD: 'un merge',
  CHERRY_PICK_HEAD: 'un cherry-pick',
  REVERT_HEAD: 'un revert',
  'rebase-merge': 'un rebase',
  'rebase-apply': 'un rebase',
  sequencer: 'una secuencia de commits',
  BISECT_LOG: 'un bisect',
};

const run = promisify(execFile);
let gitPath: string | undefined;

// Windows busca "git" primero en la carpeta de trabajo: un repo podría traer su propio git.exe.
const GIT_PROGRAM = process.platform === 'win32' ? 'git.exe' : 'git';

function findGit(): string {
  gitPath ??= (process.env.PATH ?? '')
    .split(delimiter)
    .filter(isAbsolute)
    .map((dir) => join(dir, GIT_PROGRAM))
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

interface SyncResult {
  ok: boolean;
  stdout: Buffer;
  output: string;
}

// Síncrono a propósito: entre aplicar y commitear no puede colarse otra sala ni un turno nuevo.
function gitSync(root: string, args: string[], { input, timeoutMs = GIT_TIMEOUT_MS }: { input?: string; timeoutMs?: number } = {}): SyncResult {
  const executable = findGit();
  const result = spawnSync(executable, ['-c', 'core.fsmonitor=false', '-C', root, ...args], {
    cwd: dirname(executable),
    // Los hooks corren código del repo: no reciben las claves que la persona tenga en sus variables.
    env: { ...inheritedEnv(FOR_COMMIT), GIT_TERMINAL_PROMPT: '0' },
    input: input ?? '',
    timeout: timeoutMs,
    maxBuffer: MAX_LISTING_BYTES,
    windowsHide: true,
  });
  const text = `${result.stdout ?? ''}${result.stderr ?? ''}`.replaceAll('\r\n', '\n').trim();
  const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? Buffer.alloc(0),
    output: timedOut ? `Git no terminó en ${timeoutMs / 1000} segundos.\n${text}`.trim() : text.slice(-MAX_OUTPUT_CHARS),
  };
}

const textOf = (result: SyncResult) => result.stdout.toString('utf8').trim();
const listOf = (result: SyncResult) => result.stdout.toString('utf8').split('\0').filter(Boolean);
const keysOf = (paths: string[]) => new Set(paths.map((path) => path.toLowerCase()));
const FROM_INPUT = ['--pathspec-from-file=-', '--pathspec-file-nul'];
// La opción --literal-pathspecs se hereda a los hooks y les cambiaría sus propios comandos de Git.
const literal = (paths: string[]) => paths.map((path) => `:(literal)${path}`).join('\0');

export function headOf(root: string): string | null {
  const head = gitSync(root, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']);
  return head.ok ? textOf(head) : null;
}

export function requireCommittable(root: string, paths: string[]): string {
  const refuse = (problem: string) => new RequestError(409, `No se aplicó ni se commiteó nada: ${problem}`);
  const gitDir = gitSync(root, ['rev-parse', '--absolute-git-dir']);
  if (!gitDir.ok) throw refuse('no se pudo leer el repo.');
  for (const [name, what] of Object.entries(UNFINISHED)) {
    if (existsSync(join(textOf(gitDir), name))) throw refuse(`el repo tiene ${what} a medias. Terminalo o cancelalo primero.`);
  }
  if (existsSync(join(textOf(gitDir), 'index.lock'))) {
    throw refuse('otro programa está usando Git en ese repo. Esperá a que termine; si no hay ninguno, quedó un index.lock de una caída.');
  }
  if (!gitSync(root, ['symbolic-ref', '-q', 'HEAD']).ok) throw refuse('no estás parado en una rama.');
  const head = headOf(root);
  if (!head) throw refuse('el repo todavía no tiene commits. Hacé el primero vos.');
  if (textOf(gitSync(root, ['config', '--bool', 'core.sparseCheckout'])) === 'true') {
    throw refuse('el repo usa sparse checkout.');
  }
  if (textOf(gitSync(root, ['ls-files', '-u'])) !== '') throw refuse('hay archivos con conflictos sin resolver.');
  const staged = gitSync(root, ['diff', '--cached', '--name-only', '--no-renames', '-z', '--relative']);
  if (!staged.ok) throw refuse('no se pudo leer lo que tenés preparado para commitear.');
  const wanted = keysOf(paths);
  const mixed = listOf(staged).filter((path) => wanted.has(path.toLowerCase()));
  if (mixed.length > 0) {
    throw refuse(`ya tenés cambios preparados (staged) en ${mixed.join(', ')}. Commitealos o sacalos del index primero.`);
  }
  return head;
}

export type CommitOutcome = { state: 'done'; oid: string } | { state: 'none' } | { state: 'unknown' };

// Un hook puede fallar o colgarse después de que el commit ya existe: se mira el repo, no el código de salida.
export function commitOutcome(root: string, head: string, message: string): CommitOutcome {
  const now = headOf(root);
  if (now === head) return { state: 'none' };
  const last = gitSync(root, ['log', '-1', '--format=%P%x00%B', 'HEAD']);
  if (!now || !last.ok) return { state: 'unknown' };
  const [parent, body = ''] = last.stdout.toString('utf8').split('\0');
  return parent === head && body.startsWith(message) ? { state: 'done', oid: now } : { state: 'unknown' };
}

export type CommitResult = { state: 'done'; oid: string } | { state: 'failed' | 'unknown'; output: string };

export function commitFiles(root: string, head: string, message: string, files: { path: string; exists: boolean }[]): CommitResult {
  const tracked = keysOf(listOf(gitSync(root, ['ls-files', '-z', '--cached'])));
  const isTracked = ({ path }: { path: string }) => tracked.has(path.toLowerCase());
  // Borrar un archivo que Git no seguía no deja nada para registrar.
  const included = files.filter((file) => file.exists || isTracked(file)).map(({ path }) => path);
  const fresh = files.filter((file) => file.exists && !isTracked(file)).map(({ path }) => path);
  if (included.length === 0) return { state: 'failed', output: 'Los cambios eran de archivos que Git no seguía.' };

  const forget = () => fresh.length > 0 && gitSync(root, ['reset', '-q', ...FROM_INPUT], { input: literal(fresh) });
  if (fresh.length > 0) {
    const added = gitSync(root, ['add', '--intent-to-add', ...FROM_INPUT], { input: literal(fresh) });
    if (!added.ok) {
      forget();
      return { state: 'failed', output: added.output };
    }
  }
  const commit = gitSync(root, ['commit', '--only', `--message=${message}`, ...FROM_INPUT], {
    input: literal(included),
    timeoutMs: COMMIT_TIMEOUT_MS,
  });
  const outcome = commitOutcome(root, head, message);
  if (outcome.state === 'done') return outcome;
  if (outcome.state === 'none') forget();
  return { state: outcome.state === 'none' ? 'failed' : 'unknown', output: commit.output };
}

// Lo que hay en HEAD de cada archivo con cambios sin commitear. Vacío si Git todavía no lo sigue.
export function uncommitted(root: string, paths: string[]): Map<string, Uint8Array> {
  const wanted = new Map(paths.map((path) => [path.toLowerCase(), path]));
  const read = (args: string[], input?: string) => {
    const result = gitSync(root, args, { ...(input !== undefined && { input }) });
    if (!result.ok) throw new Error(`git ${args[0]} falló: ${result.output}`);
    return result;
  };
  const pick = (result: SyncResult) => listOf(result).flatMap((path) => wanted.get(path.toLowerCase()) ?? []);
  const dirty = pick(read(['diff', '--name-only', '--no-renames', '-z', '--relative', 'HEAD']));
  const untracked = pick(read(['ls-files', '-z', '--others', '--exclude-standard']));
  const found = new Map<string, Uint8Array>(untracked.map((path) => [path, new Uint8Array()]));
  if (dirty.length === 0) return found;

  const prefix = textOf(read(['rev-parse', '--show-prefix']));
  const batch = read(['cat-file', '--batch'], dirty.map((path) => `HEAD:${prefix}${path}\n`).join(''));
  let at = 0;
  for (const path of dirty) {
    const end = batch.stdout.indexOf(10, at);
    if (end === -1) throw new Error('La respuesta de git cat-file llegó incompleta.');
    const header = batch.stdout.subarray(at, end).toString('utf8');
    at = end + 1;
    if (header.endsWith(' missing')) {
      found.set(path, new Uint8Array());
      continue;
    }
    const size = Number(header.split(' ')[2]);
    if (!Number.isInteger(size) || at + size > batch.stdout.length) throw new Error('La respuesta de git cat-file llegó incompleta.');
    found.set(path, batch.stdout.subarray(at, at + size));
    at += size + 1;
  }
  return found;
}
