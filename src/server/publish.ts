import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

const RETRIES = 5;
const RETRY_MS = 40;

export interface Step {
  path: string;
  before: string | null;
  after: string | null;
}

export interface Publication {
  id: string;
  root: string;
  steps: Step[];
  newFolders: string[];
}

export const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? '';

const oldName = (target: string, id: string) => `${target}.salas-${id}.old`;
const newName = (target: string, id: string) => `${target}.salas-${id}.new`;
export const LEFTOVER = /\.salas-[0-9a-f]{8}\.(old|new)$/i;

// El antivirus y los indexadores abren los archivos recién escritos por unos milisegundos.
function retry(work: () => void): void {
  for (let attempt = 1; ; attempt++) {
    try {
      return work();
    } catch (error) {
      if (attempt === RETRIES || !['EPERM', 'EBUSY', 'EACCES'].includes(codeOf(error))) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_MS);
    }
  }
}

function hashOf(path: string): string | null {
  try {
    return hash(readFileSync(path));
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return null;
    throw error;
  }
}

// renameSync pisa el destino en Windows. Un enlace duro falla si ya existe algo ahí.
function place(from: string, to: string): void {
  try {
    retry(() => linkSync(from, to));
  } catch (error) {
    // Los discos en exFAT o FAT32 no tienen enlaces duros.
    if (existsSync(to)) throw error;
    return retry(() => renameSync(from, to));
  }
  retry(() => unlinkSync(from));
}

const isSameFile = (a: string, b: string) => {
  const [first, second] = [a, b].map((path) => statSync(path, { bigint: true, throwIfNoEntry: false }));
  return first !== undefined && first.ino === second?.ino && first.dev === second.dev;
};

// Mac puede guardar los acentos descompuestos, y Git los informa compuestos: es el mismo archivo.
export const composed = (path: string) => (process.platform === 'darwin' ? path.normalize('NFC') : path);
export const keyOf = (path: string) => composed(path).toLowerCase();
export const isSamePath = (a: string, b: string) => keyOf(a) === keyOf(b);

// Devuelve la parte de la ruta que ya existe, escrita como está en el disco, o null si pasa por un enlace.
export function resolveFolder(root: string, folder: string): { existing: string; missing: string[] } | null {
  const parts = folder === '' || folder === '.' ? [] : folder.split('/');
  for (let count = parts.length; count >= 0; count--) {
    const wanted = parts.slice(0, count).join('/');
    const full = join(root, wanted);
    if (!lstatSync(full, { throwIfNoEntry: false })) continue;
    const actual = composed(relative(root, realpathSync.native(full)).replaceAll(sep, '/'));
    if (!isSamePath(actual, wanted) || !statSync(full).isDirectory()) return null;
    return { existing: actual, missing: parts.slice(count) };
  }
  return null;
}

export type Conflict =
  | 'conflict_folder'
  | 'conflict_exists'
  | 'conflict_missing'
  | 'conflict_link'
  | 'conflict_changed'
  | 'conflict_read_only'
  | 'conflict_unreadable';

export function inspect(root: string, { path, before }: Pick<Step, 'path' | 'before'>): Conflict | null {
  try {
    const folder = resolveFolder(root, dirname(path));
    if (!folder) return 'conflict_folder';
    const target = join(root, path);
    const stats = lstatSync(target, { throwIfNoEntry: false });
    if (before === null) return stats ? 'conflict_exists' : null;
    if (!stats) return 'conflict_missing';
    if (!stats.isFile() || stats.nlink !== 1) return 'conflict_link';
    if (hashOf(target) !== before) return 'conflict_changed';
    return (stats.mode & 0o200) === 0 ? 'conflict_read_only' : null;
  } catch {
    return 'conflict_unreadable';
  }
}

export function missingFolders(root: string, steps: Step[]): string[] {
  const folders = new Set<string>();
  for (const { path, after } of steps) {
    if (after === null) continue;
    const { existing, missing } = resolveFolder(root, dirname(path))!;
    missing.forEach((_, index) =>
      folders.add([existing, ...missing.slice(0, index + 1)].filter(Boolean).join('/')),
    );
  }
  return [...folders].sort();
}

export function publish({ id, root, steps, newFolders }: Publication, contents: Map<string, Uint8Array>): void {
  for (const folder of newFolders) mkdirSync(join(root, folder), { recursive: true });
  for (const { path, before, after } of steps) {
    if (after === null) continue;
    const target = join(root, path);
    const mode = before === null ? 0o666 : statSync(target).mode;
    writeFileSync(newName(target, id), contents.get(path)!, { flag: 'wx', mode });
    // Al crearlo, la umask puede haberle quitado alguno.
    if (before !== null) retry(() => chmodSync(newName(target, id), mode));
  }
  for (const { path, before, after } of steps) {
    const target = join(root, path);
    if (before !== null) {
      // Se aparta antes de comparar: lo que alguien guarde después ya no se puede pisar.
      retry(() => renameSync(target, oldName(target, id)));
      if (hashOf(oldName(target, id)) !== before) throw new Error(`${path} cambió mientras se aplicaba.`);
    }
    if (after !== null) place(newName(target, id), target);
  }
}

// Un programa que tenía el archivo abierto puede haber seguido escribiendo en la versión apartada.
export function cleanUp({ id, root, steps }: Publication): string[] {
  return steps.flatMap(({ path, before }) => {
    const old = oldName(join(root, path), id);
    if (before === null || !existsSync(old)) return [];
    if (hashOf(old) !== before) return [`${path}.salas-${id}.old`];
    retry(() => rmSync(old, { force: true }));
    return [];
  });
}

// Deshace solo lo que se puede atribuir a esta publicación. Devuelve los archivos con dos versiones.
export function rollBack({ id, root, steps, newFolders }: Publication): string[] {
  const kept: string[] = [];
  for (const { path, before, after } of [...steps].reverse()) {
    const target = join(root, path);
    const [old, incoming] = [oldName(target, id), newName(target, id)];
    const placed = after !== null && (!existsSync(incoming) || isSameFile(incoming, target));
    retry(() => rmSync(incoming, { force: true }));

    const displaced = before !== null && existsSync(old);
    if (placed && (displaced || before === null) && hashOf(target) === after) {
      retry(() => renameSync(target, incoming));
      if (hashOf(incoming) === after) retry(() => rmSync(incoming));
      else place(incoming, target);
    }
    if (!displaced) continue;
    if (existsSync(target)) kept.push(`${path}.salas-${id}.old`);
    else place(old, target);
  }
  for (const folder of [...newFolders].reverse()) {
    try {
      rmdirSync(join(root, folder));
    } catch {
      continue;
    }
  }
  return kept;
}
