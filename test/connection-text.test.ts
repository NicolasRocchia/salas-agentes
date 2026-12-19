import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canShorten, canWaitLonger, commandFor, describeConnection, describeDifference } from '../src/web/connectionText.ts';
import { invitationText } from '../src/web/invitationText.ts';

const target = { name: 'salas', url: 'http://127.0.0.1:4310/mcp' };
const conflict = { state: 'different', unknownFields: 0, seen: 'x'.repeat(64) } as const;

test('cada estado de la conexión tiene su texto, y configurado nunca se confunde con que entró', () => {
  assert.equal(describeConnection('codex', null, target), 'Comprobando…');
  assert.equal(describeConnection('codex', { state: 'missing-program' }, target), 'Falta instalar Codex en esta PC.');
  assert.match(describeConnection('claude-code', { state: 'absent' }, target), /Falta conectar Claude Code a Salas/);
  assert.equal(describeConnection('claude-code', { state: 'same' }, target), '✓ Claude Code está configurado para usar Salas.');
  assert.match(describeConnection('claude-code', { state: 'same' }, target, 'connect'), /^✓ Claude Code quedó conectado\. Pegá la invitación/);
  assert.match(describeConnection('claude-code', { state: 'same' }, target, 'update'), /^✓ Claude Code quedó actualizado\. Elegilo en «¿Dónde la vas a pegar\?» y pegá la invitación en un chat nuevo\.$/);
  assert.equal(describeConnection('claude-code', { state: 'outdated' }, target), describeConnection('claude-code', { state: 'same' }, target));
  assert.match(describeConnection('codex', { ...conflict, difference: 'server', address: 'https://x.com', fields: [] }, target), /llamada "salas", pero es distinta/);
  assert.equal(describeConnection('codex', { state: 'unreadable' }, target), 'No pude revisar la configuración de Codex.');
  for (const state of ['absent', 'same', 'unreadable', 'missing-program'] as const) {
    assert.doesNotMatch(describeConnection('codex', { state }, target), /Entró/);
  }
});

test('la diferencia se explica sin valores', () => {
  assert.deepEqual(describeDifference({ ...conflict, difference: 'server', address: 'https://x.com', fields: [] }), ['Servidor: https://x.com']);
  assert.deepEqual(describeDifference({ ...conflict, difference: 'address', address: 'http://127.0.0.1:4310', fields: [] }), [
    'Servidor: http://127.0.0.1:4310',
    'Apunta al mismo servidor, pero la dirección completa es distinta.',
  ]);
  assert.deepEqual(describeDifference({ ...conflict, difference: 'fields', address: 'http://127.0.0.1:4310', fields: ['headers', 'env'] }), [
    'Servidor: http://127.0.0.1:4310',
    'La dirección es la misma, pero tiene otros datos.',
    'También tiene: headers y env.',
  ]);
  assert.deepEqual(describeDifference({ ...conflict, difference: 'no_address', address: null, fields: ['type', 'command'] }), [
    'No usa una dirección: abre un programa.',
    'También tiene: type y command.',
  ]);
  assert.deepEqual(describeDifference({ ...conflict, difference: 'unknown', address: null, fields: [] }), ['No pude reconocer a dónde apunta.']);
  assert.equal(describeDifference({ ...conflict, difference: 'fields', address: null, fields: ['env'], unknownFields: 2 }).at(-1), 'También tiene: env y 2 campos que Salas no conoce.');
  assert.equal(describeDifference({ ...conflict, difference: 'fields', address: null, fields: [], unknownFields: 1 }).at(-1), 'Tiene 1 campo que Salas no conoce.');
});

test('los comandos usan el nombre y la dirección de esta instalación', () => {
  const other = { name: 'salas_prueba', url: 'http://127.0.0.1:4320/mcp' };
  assert.equal(commandFor('claude-code', 'add', other), 'claude mcp add --scope user --transport http salas_prueba http://127.0.0.1:4320/mcp');
  assert.equal(commandFor('claude-code', 'remove', other), 'claude mcp remove --scope user salas_prueba');
  assert.equal(commandFor('codex', 'add', other), 'codex mcp add salas_prueba --url http://127.0.0.1:4320/mcp');
  assert.equal(commandFor('codex', 'remove', other), 'codex mcp remove salas_prueba');
  assert.equal(commandFor('codex', 'get', other), 'codex mcp get salas_prueba');
});

test('la invitación corta solo vale con la conexión comprobada', () => {
  assert.equal(canShorten({ state: 'same' }), true);
  assert.equal(canShorten({ state: 'outdated' }), true);
  for (const state of ['absent', 'unreadable', 'missing-program'] as const) assert.equal(canShorten({ state }), false);
  assert.equal(canShorten({ ...conflict, difference: 'fields', address: 'http://127.0.0.1:4310', fields: ['headers'] }), false);
  assert.equal(canShorten(null), false);
  assert.equal(canShorten(undefined), false);
});

test('la invitación pide la espera larga solo en Claude Code con el plazo puesto', () => {
  assert.equal(canWaitLonger('claude-code', { state: 'same' }), true);
  assert.equal(canWaitLonger('claude-code', { state: 'outdated' }), false);
  assert.equal(canWaitLonger('claude-code', undefined), false);
  assert.equal(canWaitLonger('codex', { state: 'same' }), false);
  const base = { room: { id: 'sala-1', name: 'Prueba' }, target, code: 'codigo-1', short: true };
  assert.match(invitationText({ ...base, longWait: true }), /quedate escuchando con wait\. Si tu programa no la deja en segundo plano, pedí timeout 240 en las siguientes\. Si una espera se corta con error, recuperá lo que falte con read y since [^.]+ wait sin timeout\. En la sala/);
  assert.match(invitationText(base), /quedate escuchando con wait\. En la sala/);
});

test('la invitación corta solo saca la explicación para configurar el servidor', () => {
  const base = { room: { id: 'sala-1', name: 'Prueba' }, target, code: 'codigo-1' };
  const full = invitationText({ ...base, short: false });
  const short = invitationText({ ...base, short: true });
  for (const text of [full, short]) {
    for (const part of ['"Prueba" (id: sala-1)', '"salas"', target.url, 'invitation: "codigo-1"', 'wait', 'abra un chat nuevo']) {
      assert.ok(text.includes(part), part);
    }
  }
  assert.match(full, /mcpServers/);
  assert.doesNotMatch(short, /mcpServers|configuración/);
});
