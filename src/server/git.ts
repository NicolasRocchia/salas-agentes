import { execFile, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { wholeFrom } from '../shared/formats.ts';
import { inheritedEnv } from './command.ts';
import { refusal, RequestError } from './errors.ts';
import { formats, record } from './recordText.ts';

const GIT_TIMEOUT_MS = 15_000;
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

const UNFINISHED = {
  MERGE_HEAD: 'commit_unfinished_merge',
  CHERRY_PICK_HEAD: 'commit_unfinished_cherry_pick',
  REVERT_HEAD: 'commit_unfinished_revert',
  'rebase-merge': 'commit_unfinished_rebase',
  'rebase-apply': 'commit_unfinished_rebase',
  sequencer: 'commit_unfinished_sequence',
  BISECT_LOG: 'commit_unfinished_bisect',
} as const;

const run = promisify(execFile);
const GIT_PROGRAM = process.platform === 'win32' ? 'git.exe' : 'git';
let gitPath: string | undefined;

// Windows busca "git" primero en la carpeta de trabajo: un repo podría traer su propio git.exe.
function findGit(): string {
  gitPath ??= (process.env.PATH ?? '')
    .split(delimiter)
    .filter(isAbsolute)
    .map((dir) => join(dir, GIT_PROGRAM))
    .find((path) => existsSync(path));
  if (!gitPath) throw refusal(409, 'git_missing');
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
  }).catch((error) => {
    throw error.killed ? refusal(409, 'git_timed_out') : error;
  });
  return stdout;
}

export async function requireGitFolder(path: string, ask = git): Promise<string> {
  if (!isAbsolute(path)) throw refusal(400, 'repo_path_not_absolute');
  let root: string;
  try {
    root = await realpath(path);
    if (!(await stat(root)).isDirectory()) throw new Error('No es una carpeta.');
  } catch {
    throw refusal(400, 'repo_folder_not_found');
  }
  const inside = await ask(root, ['rev-parse', '--is-inside-work-tree']).catch((error) => {
    if (error instanceof RequestError) throw error;
    if (/dubious ownership/.test(error.stderr)) throw refusal(400, 'repo_folder_not_trusted');
    return '';
  });
  if (inside.trim() !== 'true') throw refusal(400, 'repo_folder_not_git');
  return root;
}

export async function isIgnored(root: string, path: string): Promise<boolean> {
  try {
    await git(root, ['check-ignore', '-q', '--', `./${path}`]);
    return true;
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return false;
    if (error instanceof RequestError) throw error;
    throw refusal(409, 'edit_git_rejects_path');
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
    throw refusal(409, 'repo_unreadable');
  }
}

interface SyncResult {
  ok: boolean;
  timedOut: boolean;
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
  const said = wholeFrom(text, text.length - MAX_OUTPUT_CHARS);
  const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  return {
    ok: result.status === 0,
    timedOut,
    stdout: result.stdout ?? Buffer.alloc(0),
    output: timedOut ? `${record().commit.timedOut({ limit: formats().seconds(timeoutMs / 1000) })}\n${said}`.trim() : said,
  };
}

const textOf = (result: SyncResult) => result.stdout.toString('utf8').trim();
const listOf = (result: SyncResult) => result.stdout.toString('utf8').split('\0').filter(Boolean);
const keysOf = (paths: string[]) => new Set(paths.map((path) => path.toLowerCase()));
const FROM_INPUT = ['--pathspec-from-file=-', '--pathspec-file-nul'];
// La opción --literal-pathspecs se hereda a los hooks y les cambiaría sus propios comandos de Git.
const literal = (paths: string[]) => paths.map((path) => `:(literal)${path}`).join('\0');

export function headOf(root: string, ask = (args: string[]) => gitSync(root, args)): string | null {
  const head = ask(['rev-parse', '-q', '--verify', 'HEAD^{commit}']);
  return head.ok ? textOf(head) : null;
}

export function requireCommittable(root: string, paths: string[]): string {
  const ask = (args: string[]) => {
    const result = gitSync(root, args);
    if (result.timedOut) throw refusal(409, 'commit_git_timed_out');
    return result;
  };
  const gitDir = ask(['rev-parse', '--absolute-git-dir']);
  if (!gitDir.ok) throw refusal(409, 'commit_repo_unreadable');
  for (const [name, code] of Object.entries(UNFINISHED)) {
    if (existsSync(join(textOf(gitDir), name))) throw refusal(409, code);
  }
  if (existsSync(join(textOf(gitDir), 'index.lock'))) throw refusal(409, 'commit_git_busy');
  if (!ask(['symbolic-ref', '-q', 'HEAD']).ok) throw refusal(409, 'commit_no_branch');
  const head = headOf(root, ask);
  if (!head) throw refusal(409, 'commit_no_commits');
  if (textOf(ask(['config', '--bool', 'core.sparseCheckout'])) === 'true') throw refusal(409, 'commit_sparse_checkout');
  if (textOf(ask(['ls-files', '-u'])) !== '') throw refusal(409, 'commit_unresolved');
  const staged = ask(['diff', '--cached', '--name-only', '--no-renames', '-z', '--relative']);
  if (!staged.ok) throw refusal(409, 'commit_staged_unreadable');
  const wanted = keysOf(paths);
  const mixed = listOf(staged).filter((path) => wanted.has(path.toLowerCase()));
  if (mixed.length > 0) throw refusal(409, 'commit_staged', { paths: mixed.join(', ') });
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
  const listed = gitSync(root, ['ls-files', '-z', '--cached']);
  if (!listed.ok) return { state: 'failed', output: listed.output };
  const tracked = keysOf(listOf(listed));
  const isTracked = ({ path }: { path: string }) => tracked.has(path.toLowerCase());
  // Borrar un archivo que Git no seguía no deja nada para registrar.
  const included = files.filter((file) => file.exists || isTracked(file)).map(({ path }) => path);
  const fresh = files.filter((file) => file.exists && !isTracked(file)).map(({ path }) => path);
  if (included.length === 0) return { state: 'failed', output: record().commit.untracked };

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
