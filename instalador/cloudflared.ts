import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// En Windows cloudflared no se actualiza solo y Cloudflare da soporte a las versiones de hasta un año:
// al subir la versión de Salas, revisar si hay que subir esta y copiar la suma de la página de la release.
export const CLOUDFLARED = {
  version: '2026.12.0',
  sha256: 'd0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba',
  path: join(import.meta.dirname, '..', 'vendor', 'cloudflared', 'cloudflared.exe'),
};

const url = `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED.version}/cloudflared-windows-amd64.exe`;

export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export function isExpected(path: string, sha256 = CLOUDFLARED.sha256): boolean {
  return existsSync(path) && sha256Of(readFileSync(path)) === sha256;
}

export async function ensureCloudflared({ path, sha256 } = CLOUDFLARED, download: () => Promise<Uint8Array> = fromRelease): Promise<'ya estaba' | 'descargado'> {
  if (isExpected(path, sha256)) return 'ya estaba';
  rmSync(path, { force: true });
  const bytes = await download();
  if (sha256Of(bytes) !== sha256) {
    throw new Error(`El cloudflared descargado no coincide con la suma fijada (${sha256}). No se empaqueta.`);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  return 'descargado';
}

async function fromRelease(): Promise<Uint8Array> {
  console.log(`Descargando cloudflared ${CLOUDFLARED.version} de ${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo descargar cloudflared: ${response.status}.`);
  return new Uint8Array(await response.arrayBuffer());
}

if (import.meta.main) {
  console.log(`cloudflared ${CLOUDFLARED.version}: ${await ensureCloudflared()}.`);
}
