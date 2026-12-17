import assert from 'node:assert/strict';
import test from 'node:test';
import { chatArguments, quoteWindowsArg } from '../src/server/open-chat.ts';

const room = '11111111-1111-4111-8111-111111111111';
const request = '22222222-2222-4222-8222-222222222222';
test('configuración por sesión y ningún bypass global de permisos', () => {
  for (const adapter of ['claude-code', 'codex'] as const) {
    const args = chatArguments(adapter, room, request, 'http://127.0.0.1:4310/mcp');
    assert.ok(args.at(-1)!.includes(room));
    assert.ok(args.every((arg) => !arg.includes('dangerously')));
    assert.ok(args.join(' ').includes('salas_chat_22222222222242228222222222222222'));
  }
  const claude = chatArguments('claude-code', room, request, 'http://127.0.0.1:4310/mcp');
  assert.equal(claude.at(-2), '--strict-mcp-config');
  assert.ok(claude.includes('--allowedTools'));
  assert.throws(() => chatArguments('codex', ';exit', request, 'http://127.0.0.1:4310/mcp'));
});
test('quoting de argumento vacío, comilla y barra final', () => {
  assert.equal(quoteWindowsArg(''), '""');
  assert.equal(quoteWindowsArg('dos palabras'), '"dos palabras"');
  assert.equal(quoteWindowsArg('C:\\ruta\\'), '"C:\\ruta\\\\"');
});
