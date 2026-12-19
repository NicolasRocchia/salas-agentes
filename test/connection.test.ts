import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readClaudeConfig, readCodexGet } from '../src/server/adapters/connection.ts';
import type { Connection } from '../src/shared/connections.ts';

const wanted = { name: 'salas', url: 'http://127.0.0.1:4310/mcp' };
const ORIGIN = 'http://127.0.0.1:4310';
const claude = (mcpServers: unknown, rest: object = {}) => JSON.stringify({ numStartups: 3, ...rest, mcpServers });
const stateOf = (connection: Connection) => connection.state;
const kindOf = (connection: Connection) => (connection.state === 'different' ? connection.difference : connection.state);

const CODEX_ENTRY = {
  name: 'salas',
  enabled: true,
  disabled_reason: null,
  transport: {
    type: 'streamable_http',
    url: 'http://127.0.0.1:4310/mcp',
    bearer_token_env_var: null,
    http_headers: null,
    env_http_headers: null,
    http_headers_helper: null,
  },
  enabled_tools: null,
  disabled_tools: null,
  startup_timeout_sec: null,
  tool_timeout_sec: null,
};
const codex = (changes: object = {}, transport: object = {}) => ({
  exitCode: 0,
  stdout: JSON.stringify({ ...CODEX_ENTRY, ...changes, transport: { ...CODEX_ENTRY.transport, ...transport } }, null, 2),
  stderr: '',
});
const CODEX_ABSENT = { exitCode: 1, stdout: '', stderr: "Error: No MCP server named 'salas' found.\n" };

test('Claude Code: sin archivo, sin conexiones o sin esa conexión, no existe', () => {
  assert.equal(stateOf(readClaudeConfig(null, wanted)), 'absent');
  assert.equal(stateOf(readClaudeConfig('{"numStartups":3}', wanted)), 'absent');
  assert.equal(stateOf(readClaudeConfig(claude({ otra: { type: 'http', url: wanted.url } }), wanted)), 'absent');
  assert.equal(stateOf(readClaudeConfig(claude({ salas_prueba: { type: 'http', url: wanted.url } }), wanted)), 'absent');
});

test('Claude Code: lo que no se entiende es ilegible, nunca inexistente', () => {
  for (const text of ['{ roto', '', '[]', 'null', '"texto"', claude([]), claude('salas'), claude(null)]) {
    assert.equal(stateOf(readClaudeConfig(text, wanted)), 'unreadable', text);
  }
});

test('Claude Code: es la misma solo si coincide entera', () => {
  const ours = { type: 'http', url: wanted.url, timeout: 300_000 };
  assert.equal(stateOf(readClaudeConfig(claude({ salas: ours }), wanted)), 'same');
  assert.equal(stateOf(readClaudeConfig(claude({ salas: { timeout: 300_000, url: wanted.url, type: 'http' }, otra: { command: 'x' } }), wanted)), 'same');
  assert.equal(stateOf(readClaudeConfig(claude({ salas: { type: 'http', url: wanted.url } }), wanted)), 'outdated');
  for (const entry of [
    { ...ours, timeout: 600_000 }, { ...ours, timeout: '300000' }, { ...ours, timeout: null }, { ...ours, headers: {} },
    { ...ours, type: 'sse' }, { url: wanted.url }, { type: 'http', url: `${wanted.url}/` },
  ]) {
    assert.equal(stateOf(readClaudeConfig(claude({ salas: entry }), wanted)), 'different', JSON.stringify(entry));
  }

  const otherPort = readClaudeConfig(claude({ salas: { type: 'http', url: 'http://127.0.0.1:4320/mcp' } }), wanted);
  assert.deepEqual({ ...otherPort, seen: '' }, { state: 'different', difference: 'server', address: 'http://127.0.0.1:4320', fields: [], unknownFields: 0, seen: '' });

  const withHeaders = readClaudeConfig(claude({ salas: { type: 'http', url: wanted.url, headers: { Authorization: 'Bearer uno' } } }), wanted);
  assert.deepEqual({ ...withHeaders, seen: '' }, { state: 'different', difference: 'fields', address: 'http://127.0.0.1:4310', fields: ['headers'], unknownFields: 0, seen: '' });

  const emptyExtra = readClaudeConfig(claude({ salas: { type: 'http', url: wanted.url, campo_desconocido: null } }), wanted);
  assert.deepEqual({ ...emptyExtra, seen: '' }, { state: 'different', difference: 'fields', address: 'http://127.0.0.1:4310', fields: [], unknownFields: 1, seen: '' });

  const stdio = readClaudeConfig(claude({ salas: { type: 'stdio', command: 'cmd', args: ['/c', 'x'], env: { CLAVE: 'secreta' } } }), wanted);
  assert.deepEqual({ ...stdio, seen: '' }, { state: 'different', difference: 'no_address', address: null, fields: ['type', 'args', 'command', 'env'], unknownFields: 0, seen: '' });

  for (const entry of ['http://127.0.0.1:4310/mcp', null, 7, []]) {
    assert.equal(stateOf(readClaudeConfig(claude({ salas: entry }), wanted)), 'different', JSON.stringify(entry));
  }
});

test('la diferencia no muestra valores, y la huella cambia cuando cambia un valor oculto', () => {
  const entry = (token: string, url = 'https://usuario:clave@ejemplo.com/tramo-secreto/mcp?token=abc#x') =>
    readClaudeConfig(claude({ salas: { type: 'http', url, headers: { Authorization: token } } }), wanted);
  const one = entry('Bearer uno');
  const other = entry('Bearer dos');
  assert.ok(one.state === 'different' && other.state === 'different');
  assert.equal(one.address, 'https://ejemplo.com');
  assert.doesNotMatch(JSON.stringify({ ...one, seen: '' }), /uno|clave|abc|usuario|tramo/);
  assert.match(one.seen, /^[0-9a-f]{64}$/);
  assert.notEqual(one.seen, other.seen);
  const again = entry('Bearer uno');
  assert.equal(again.state === 'different' && again.seen, one.seen);

  const reordered = readClaudeConfig(claude({ salas: { headers: { Authorization: 'Bearer uno' }, url: 'https://usuario:clave@ejemplo.com/tramo-secreto/mcp?token=abc#x', type: 'http' } }), wanted);
  assert.equal(reordered.state === 'different' && reordered.seen, one.seen);
});

test('Codex: no existe solo ante su mensaje exacto y para ese nombre', () => {
  assert.equal(stateOf(readCodexGet(CODEX_ABSENT, wanted)), 'absent');
  assert.equal(stateOf(readCodexGet({ ...CODEX_ABSENT, stderr: `WARNING: proceeding, even though we could not create PATH aliases\n${CODEX_ABSENT.stderr}` }, wanted)), 'absent');
  assert.equal(stateOf(readCodexGet({ ...CODEX_ABSENT, stderr: "Error: No MCP server named 'salas.x' found.\n" }, { ...wanted, name: 'salas.x' })), 'absent');

  const unreadable = [
    { ...CODEX_ABSENT, stderr: "Error: No MCP server named 'otra' found.\n" },
    { ...CODEX_ABSENT, stderr: "Error: No MCP server named 'salasX' found.\n" },
    { ...CODEX_ABSENT, exitCode: 2 },
    { ...CODEX_ABSENT, exitCode: null },
    { ...CODEX_ABSENT, stdout: '{}' },
    { exitCode: 1, stdout: '', stderr: 'Error: failed to load bootstrap configuration\n\nCaused by:\n    0: config.toml:1:19: unclosed table' },
    { exitCode: 1, stdout: '', stderr: '' },
    { exitCode: 0, stdout: '', stderr: '' },
    { exitCode: 0, stdout: '{ "name": "salas", ', stderr: '' },
    { exitCode: 0, stdout: '[]', stderr: '' },
    { exitCode: 0, stdout: JSON.stringify({ ...CODEX_ENTRY, name: 'otra' }), stderr: '' },
    { exitCode: 0, stdout: JSON.stringify({ ...CODEX_ENTRY, transport: null }), stderr: '' },
    { exitCode: 0, stdout: JSON.stringify({ ...CODEX_ENTRY, enabled: 'true' }), stderr: '' },
  ];
  for (const output of unreadable) assert.equal(stateOf(readCodexGet(output, wanted)), 'unreadable', JSON.stringify(output));
  assert.equal(stateOf(readCodexGet({ ...CODEX_ABSENT, stderr: "Error: No MCP server named 'salas.x' found.\n" }, { ...wanted, name: 'salasyx' })), 'unreadable');
});

test('Codex: es la misma solo si no trae nada más', () => {
  assert.equal(stateOf(readCodexGet(codex(), wanted)), 'same');

  const cases: [object, object, string[], string | null, number?][] = [
    [{}, { url: 'http://127.0.0.1:4320/mcp' }, [], 'http://127.0.0.1:4320'],
    [{ campo_desconocido: null }, {}, [], ORIGIN, 1],
    [{}, { campo_desconocido: null }, [], ORIGIN, 1],
    [{ enabled: false, disabled_reason: 'manual' }, {}, ['enabled', 'disabled_reason'], ORIGIN],
    [{}, { bearer_token_env_var: 'CLAVE' }, ['transport.bearer_token_env_var'], ORIGIN],
    [{}, { http_headers: { Authorization: 'Bearer uno' } }, ['transport.http_headers'], ORIGIN],
    [{ tool_timeout_sec: 120 }, {}, ['tool_timeout_sec'], ORIGIN],
    [{ campo_nuevo: 'x' }, {}, [], ORIGIN, 1],
    [{}, { type: 'stdio', url: undefined, command: 'cmd' }, ['transport.type', 'transport.command'], null],
  ];
  for (const [changes, transport, fields, address, unknownFields = 0] of cases) {
    const read = readCodexGet(codex(changes, transport), wanted);
    assert.deepEqual({ ...read, seen: '', difference: 'fields' }, { state: 'different', difference: 'fields', address, fields, unknownFields, seen: '' }, JSON.stringify([changes, transport]));
  }

  const one = readCodexGet(codex({}, { http_headers: { Authorization: 'Bearer uno' } }), wanted);
  const other = readCodexGet(codex({}, { http_headers: { Authorization: 'Bearer dos' } }), wanted);
  assert.ok(one.state === 'different' && other.state === 'different' && one.seen !== other.seen);
  assert.doesNotMatch(JSON.stringify({ ...one, seen: '' }), /uno/);
});

test('la diferencia dice qué cambia sin mostrar valores', () => {
  const claudeKind = (entry: unknown) => kindOf(readClaudeConfig(claude({ salas: entry }), wanted));
  assert.equal(claudeKind({ type: 'http', url: 'https://ejemplo.com/mcp' }), 'server');
  assert.equal(claudeKind({ type: 'http', url: 'http://127.0.0.1:4310/otra' }), 'address');
  assert.equal(claudeKind({ type: 'http', url: 'http://127.0.0.1:4310/mcp?token=abc' }), 'address');
  assert.equal(claudeKind({ type: 'http', url: wanted.url, headers: { A: 'x' } }), 'fields');
  assert.equal(claudeKind({ type: 'sse', url: wanted.url }), 'fields');
  assert.equal(claudeKind({ type: 'stdio', command: 'cmd' }), 'no_address');
  for (const entry of [{ type: 'http' }, { type: 'http', url: 'sin esquema' }, { type: 'http', url: 7 }, 'texto', null]) {
    assert.equal(claudeKind(entry), 'unknown', JSON.stringify(entry));
  }

  assert.equal(kindOf(readCodexGet(codex({}, { url: 'https://ejemplo.com/mcp' }), wanted)), 'server');
  assert.equal(kindOf(readCodexGet(codex({}, { url: 'http://127.0.0.1:4310/otra' }), wanted)), 'address');
  assert.equal(kindOf(readCodexGet(codex({ enabled: false }), wanted)), 'fields');
  assert.equal(kindOf(readCodexGet(codex({}, { type: 'stdio', url: undefined, command: 'cmd' }), wanted)), 'no_address');
  assert.equal(kindOf(readCodexGet(codex({}, { url: 'sin esquema' }), wanted)), 'unknown');
});

test('el nombre de un campo desconocido no llega a la pantalla', () => {
  const secret = 'https://ejemplo.com/privado?token=secreto';
  const reads = [
    readClaudeConfig(claude({ salas: { type: 'http', url: wanted.url, [secret]: null } }), wanted),
    readCodexGet(codex({ [secret]: null }), wanted),
    readCodexGet(codex({}, { [secret]: 'x' }), wanted),
  ];
  for (const read of reads) {
    assert.ok(read.state === 'different');
    assert.deepEqual([read.fields, read.unknownFields], [[], 1]);
    assert.doesNotMatch(JSON.stringify(read), /secreto|privado/);
  }
});
