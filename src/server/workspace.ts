import { copyFile, mkdir, readdir, readlink, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { Entry } from './changes.ts';
import { refusal } from './errors.ts';
import { listFiles } from './git.ts';
import { keyOf } from './publish.ts';
import { isExcluded, openListed } from './repo.ts';

const PARALLEL = 32;

type Pair = [from: string, to: string];

async function forEach<T>(items: Iterable<T>, signal: AbortSignal, work: (item: T) => Promise<unknown>): Promise<void> {
  const pending = [...items].values();
  const workers = Array.from({ length: PARALLEL }, async () => {
    for (const item of pending) {
      signal.throwIfAborted();
      await work(item);
    }
  });
  // Se espera a todos aunque uno falle: si no, seguirían escribiendo mientras se borra la carpeta.
  const failed = (await Promise.allSettled(workers)).find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

function relocate(path: string, places: Pair[]): string | null {
  for (const [from, to] of places) {
    const inside = relative(from, path);
    if (!isAbsolute(inside) && !/^\.\.([\\/]|$)/.test(inside)) return join(to, inside);
  }
  return null;
}

// Los paquetes de un monorepo son enlaces al código: tienen que apuntar a la copia y no al original.
async function copyLink([from, to]: Pair, places: Pair[]): Promise<void> {
  const target = resolve(dirname(from), await readlink(from));
  const stats = await stat(target).catch(() => null);
  const copy = relocate(target, places);
  if (stats?.isFile()) {
    // Un programa de .bin carga lo suyo por rutas relativas: copiado suelto no arranca. En Windows npm no los enlaza, y crear esos enlaces pide permisos.
    if (copy && process.platform !== 'win32') await symlink(copy, to);
    else await copyFile(target, to);
  }
  if (!stats?.isDirectory()) return;
  // Un enlace al original dejaría que la corrida escriba fuera de la copia.
  if (!copy) throw refusal(409, 'run_link_outside', { from, target });
  await symlink(copy, to, 'junction');
}

async function copyListed(root: string, path: string, target: string): Promise<void> {
  const opened = await openListed(root, path).catch((error) => {
    // Git también lista lo que se borró de la carpeta y todavía no se commiteó.
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    throw error;
  });
  if (!opened) return;
  await opened.file.close();
  await mkdir(dirname(join(target, path)), { recursive: true });
  await copyFile(join(root, path), join(target, path));
}

async function copyTree(tree: Pair, places: Pair[], signal: AbortSignal): Promise<void> {
  const files: Pair[] = [];
  const links: Pair[] = [];
  let folders = [tree];
  while (folders.length > 0) {
    const inner: Pair[] = [];
    await forEach(folders, signal, async ([from, to]) => {
      await mkdir(to, { recursive: true });
      for (const entry of await readdir(from, { withFileTypes: true })) {
        const pair: Pair = [join(from, entry.name), join(to, entry.name)];
        if (entry.isSymbolicLink()) links.push(pair);
        else if (entry.isDirectory()) inner.push(pair);
        else if (entry.isFile()) files.push(pair);
      }
    });
    folders = inner;
  }
  await forEach(files, signal, ([from, to]) => copyFile(from, to));
  await forEach(links, signal, (link) => copyLink(link, places));
}

export async function copyRepo(
  root: string,
  entries: Map<string, Entry>,
  target: string,
  signal: AbortSignal,
): Promise<void> {
  const listed = (await listFiles(root)).filter((path) => !isExcluded(path) && !entries.has(keyOf(path)));
  const own = [...entries.values()].filter((entry) => entry.content !== null);
  await mkdir(target, { recursive: true });
  // El código va primero: node_modules tarda, y en ese rato la persona puede seguir editando.
  await forEach(listed, signal, (path) => copyListed(root, path, target));

  const packages = [...listed, ...own.map(({ path }) => path)].filter((path) => /(^|\/)package\.json$/i.test(path));
  for (const folder of new Set(['', ...packages.map((path) => path.slice(0, -'package.json'.length))])) {
    const modules = await realpath(join(root, folder, 'node_modules')).catch(() => null);
    if (!modules) continue;
    const copy: Pair = [modules, join(target, folder, 'node_modules')];
    await copyTree(copy, [copy, [root, target]], signal);
  }

  await forEach(entries.values(), signal, async ({ path, content }) => {
    if (content === null) return rm(join(target, path), { force: true });
    await mkdir(dirname(join(target, path)), { recursive: true });
    const original = await stat(join(root, path)).catch(() => null);
    await writeFile(join(target, path), content, { mode: original?.mode });
  });
}
