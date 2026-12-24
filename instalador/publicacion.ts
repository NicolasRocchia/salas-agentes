import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256Of } from './cloudflared.ts';

const root = join(import.meta.dirname, '..');

/** Los cambios de una versión, tal como están en CHANGELOG.md. */
export function changesOf(version: string, changelog: string): string {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## ${version} - `));
  if (start === -1) throw new Error(`CHANGELOG.md no tiene la sección "## ${version} - fecha".`);
  const length = lines.slice(start + 1).findIndex((line) => line.startsWith('## '));
  const changes = lines.slice(start + 1, length === -1 ? undefined : start + 1 + length).join('\n').trim();
  if (!changes) throw new Error(`La sección ${version} de CHANGELOG.md está vacía.`);
  return changes;
}

export function checkTag(tag: string, version: string): void {
  if (tag !== `v${version}`) throw new Error(`El tag ${tag} no coincide con la versión de package.json: se esperaba v${version}.`);
}

export function describeInstaller(name: string, bytes: Uint8Array, changes: string): { checksum: string; notes: string } {
  const sum = sha256Of(bytes);
  return {
    checksum: `${sum}  ${name}\n`,
    notes: `${changes}\n\nSHA-256 de \`${name}\`: \`${sum}\`\n`,
  };
}

if (import.meta.main) {
  const [command, tag] = process.argv.slice(2);
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
  const changes = changesOf(version, readFileSync(join(root, 'CHANGELOG.md'), 'utf8'));

  if (command === 'comprobar') {
    if (tag) checkTag(tag, version);
    console.log(`Versión ${version}: lista para armar.`);
  } else if (command === 'describir') {
    const name = `Salas-Setup-${version}.exe`;
    const { checksum, notes } = describeInstaller(name, readFileSync(join(root, 'release', name)), changes);
    writeFileSync(join(root, 'release', `${name}.sha256`), checksum);
    writeFileSync(join(root, 'release', 'notas.md'), notes);
    console.log(checksum.trim());
  } else {
    throw new Error('Uso: node instalador/publicacion.ts comprobar [tag] | describir');
  }
}
