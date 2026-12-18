const LATEST_RELEASE = 'https://api.github.com/repos/NicolasRocchia/salas-agentes/releases/latest';
const MAX_BYTES = 1_048_576;
const TIMEOUT_MS = 5_000;
const VERSION = /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

type Version = [number, number, number];
export type UpdateCheck = () => Promise<string | null>;

export function parseVersion(text: unknown): Version | null {
  const match = typeof text === 'string' ? VERSION.exec(text) : null;
  return match && [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isNewer(candidate: Version, current: Version): boolean {
  const at = candidate.findIndex((part, index) => part !== current[index]);
  return at !== -1 && candidate[at]! > current[at]!;
}

async function readText(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

async function askLatest(current: Version, fetcher: typeof fetch): Promise<string | null> {
  try {
    const response = await fetcher(LATEST_RELEASE, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'salas-agentes' },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const text = await readText(response);
    const release = text === null ? null : JSON.parse(text);
    if (!release || release.draft !== false || release.prerelease !== false) return null;
    const latest = parseVersion(release.tag_name);
    return latest && isNewer(latest, current) ? latest.join('.') : null;
  } catch {
    return null;
  }
}

// Una sola consulta por vez que se abre la app: ni un fallo ni una página local pueden hacerla repetir.
export function createUpdateCheck(currentVersion: string, fetcher: typeof fetch = fetch): UpdateCheck {
  const current = parseVersion(currentVersion);
  let asked: Promise<string | null> | undefined;
  return () => (asked ??= current ? askLatest(current, fetcher) : Promise.resolve(null));
}
