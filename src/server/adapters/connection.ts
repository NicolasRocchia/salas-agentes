import { createHash } from 'node:crypto';
import type { Connection, Difference } from '../../shared/connections.ts';
import { CALL_LIMIT_SECONDS } from '../../shared/listening.ts';

export interface Wanted {
  name: string;
  url: string;
}

const CLAUDE_TIMEOUT_MS = CALL_LIMIT_SECONDS * 1000;

export interface CliOutput {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

const UNREADABLE: Connection = { state: 'unreadable' };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!isRecord(value)) return JSON.stringify(value) ?? 'null';
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

// La huella cubre también los valores que no se muestran: cambiar una clave por otra tiene que invalidarla.
const seenOf = (entry: unknown) => createHash('sha256').update(canonical(entry)).digest('hex');

// Solo el servidor: el usuario, la ruta y la consulta de una dirección pueden llevar claves.
function addressOf(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const { origin } = new URL(url);
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

const CODEX_EMPTY = ['disabled_reason', 'enabled_tools', 'disabled_tools', 'startup_timeout_sec', 'tool_timeout_sec'];
const CODEX_TRANSPORT_EMPTY = ['bearer_token_env_var', 'http_headers', 'env_http_headers', 'http_headers_helper'];

// El nombre de un campo desconocido puede ser cualquier texto, también una clave: solo se muestran estos.
const SHOWN_FIELDS = new Set([
  ...['type', 'command', 'args', 'env', 'cwd', 'headers', 'headersHelper', 'oauth', 'timeout', 'enabled'],
  ...CODEX_EMPTY,
  ...['type', 'command', 'args', 'env', 'env_vars', 'cwd', ...CODEX_TRANSPORT_EMPTY].map((key) => `transport.${key}`),
]);

// Un campo que no se conoce cuenta aunque venga vacío: "coincide entera" no admite nada de más.
const extra = (entry: Record<string, unknown>, expected: string[], empty: string[] = []) =>
  Object.keys(entry).filter((key) => !expected.includes(key) && !(empty.includes(key) && entry[key] === null)).sort();

function differenceOf(holder: unknown, address: string | null, wanted: Wanted): Difference {
  if (!isRecord(holder)) return 'unknown';
  if (holder.url === undefined || holder.url === null) return typeof holder.command === 'string' ? 'no_address' : 'unknown';
  if (address === null) return 'unknown';
  if (address !== addressOf(wanted.url)) return 'server';
  return holder.url === wanted.url ? 'fields' : 'address';
}

function different(entry: unknown, holder: unknown, fields: string[], wanted: Wanted): Connection {
  const address = isRecord(holder) ? addressOf(holder.url) : null;
  const shown = fields.filter((field) => SHOWN_FIELDS.has(field));
  return {
    state: 'different',
    difference: differenceOf(holder, address, wanted),
    address,
    fields: shown,
    unknownFields: fields.length - shown.length,
    seen: seenOf(entry),
  };
}

export function readClaudeConfig(text: string | null, wanted: Wanted): Connection {
  const { name, url } = wanted;
  if (text === null) return { state: 'absent' };
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    return UNREADABLE;
  }
  if (!isRecord(config)) return UNREADABLE;
  const servers = config.mcpServers;
  if (servers === undefined) return { state: 'absent' };
  if (!isRecord(servers)) return UNREADABLE;
  if (!Object.hasOwn(servers, name)) return { state: 'absent' };
  const entry = servers[name];
  if (!isRecord(entry)) return different(entry, null, [], wanted);
  const fields = extra(entry, ['type', 'url']);
  if (entry.type === 'http' && entry.url === url) {
    if (fields.length === 0) return { state: 'outdated' };
    if (fields.length === 1 && entry.timeout === CLAUDE_TIMEOUT_MS) return { state: 'same' };
  }
  return different(entry, entry, entry.type === 'http' ? fields : ['type', ...fields], wanted);
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function readCodexGet({ exitCode, stdout, stderr }: CliOutput, wanted: Wanted): Connection {
  const { name, url } = wanted;
  if (exitCode === 1 && stdout.trim() === '' && new RegExp(`^Error: No MCP server named '${escaped(name)}' found\\.\\s*$`, 'm').test(stderr)) {
    return { state: 'absent' };
  }
  if (exitCode !== 0) return UNREADABLE;
  let entry: unknown;
  try {
    entry = JSON.parse(stdout);
  } catch {
    return UNREADABLE;
  }
  if (!isRecord(entry) || entry.name !== name || typeof entry.enabled !== 'boolean' || !isRecord(entry.transport)) return UNREADABLE;
  const { transport } = entry;
  const fields = [
    ...extra(entry, ['name', 'enabled', 'transport'], CODEX_EMPTY),
    ...extra(transport, ['type', 'url'], CODEX_TRANSPORT_EMPTY).map((key) => `transport.${key}`),
  ];
  const plain = entry.enabled && transport.type === 'streamable_http' && transport.url === url && fields.length === 0;
  if (plain) return { state: 'same' };
  const shown = [...(entry.enabled ? [] : ['enabled']), ...(transport.type === 'streamable_http' ? [] : ['transport.type']), ...fields];
  return different(entry, transport, shown, wanted);
}

// mcp add no tiene opción de plazo. Ninguno de los dos pisa una entrada que ya existe.
export const CLAUDE_CONNECTION = {
  add: ({ name, url }: Wanted) => ['mcp', 'add-json', '--scope', 'user', name, JSON.stringify({ type: 'http', url, timeout: CLAUDE_TIMEOUT_MS })],
  addPrevious: ({ name, url }: Wanted) => ['mcp', 'add', '--scope', 'user', '--transport', 'http', name, url],
  remove: ({ name }: Wanted) => ['mcp', 'remove', '--scope', 'user', name],
};

// add reemplaza en silencio una entrada con el mismo nombre.
export const CODEX_CONNECTION = {
  get: ({ name }: Wanted) => ['mcp', 'get', name, '--json'],
  add: ({ name, url }: Wanted) => ['mcp', 'add', name, '--url', url],
  remove: ({ name }: Wanted) => ['mcp', 'remove', name],
};
