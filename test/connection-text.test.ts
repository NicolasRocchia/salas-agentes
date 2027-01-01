import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AdapterId } from '../src/shared/adapters.ts';
import type { ProgramConnection } from '../src/shared/connections.ts';
import { setLanguage, texts, type Language } from '../src/shared/texts/index.ts';
import { canShorten, canWaitLonger, commandFor, describeConnection, describeDifference } from '../src/web/connectionText.ts';
import { comeBackText } from '../src/web/comeBackText.ts';
import { invitationText } from '../src/web/invitationText.ts';

const target = { name: 'salas', url: 'http://127.0.0.1:4310/mcp' };
const conflict = { state: 'different', unknownFields: 0, seen: 'x'.repeat(64) } as const;
const LOCAL = 'http://127.0.0.1:4310';

type Said = Record<Exclude<Language, 'prueba'>, string>;
type Done = 'connect' | 'update' | undefined;

const CONNECTED: Said = {
  es: '✓ Claude Code quedó conectado. Pegá la invitación en tu chat. Si todavía no ve a Salas, abrí uno nuevo y pegala ahí.',
  en: "✓ Claude Code is now connected. Paste the invitation into your chat. If it still can't see Salas, open a new one and paste it there.",
};
const UPDATED: Said = {
  es: '✓ Claude Code quedó actualizado. Elegilo en «¿Dónde la vas a pegar?» y pegá la invitación en un chat nuevo.',
  en: "✓ Claude Code's connection is now updated. Choose it under “Where will you paste it?” and paste the invitation into a new chat.",
};
const CONFIGURED: Said = { es: '✓ Claude Code está configurado para usar Salas.', en: '✓ Claude Code is set up to use Salas.' };
const ABSENT: Said = { es: 'Falta conectar Codex a Salas. Se hace una sola vez.', en: 'Codex still needs to be connected to Salas. You only need to do it once.' };

const STATES: [AdapterId, ProgramConnection | null, Done, Said][] = [
  ['codex', null, undefined, { es: 'Comprobando…', en: 'Checking…' }],
  ['codex', null, 'connect', { es: 'Comprobando…', en: 'Checking…' }],
  ['codex', { state: 'missing-program' }, undefined, { es: 'Falta instalar Codex en esta PC.', en: "Codex isn't installed on this PC." }],
  ['claude-code', { state: 'missing-program' }, 'update', { es: 'Falta instalar Claude Code en esta PC.', en: "Claude Code isn't installed on this PC." }],
  ['codex', { state: 'absent' }, undefined, ABSENT],
  ['codex', { state: 'absent' }, 'connect', ABSENT],
  ['claude-code', { state: 'same' }, undefined, CONFIGURED],
  ['claude-code', { state: 'outdated' }, undefined, CONFIGURED],
  ['claude-code', { state: 'same' }, 'connect', CONNECTED],
  ['claude-code', { state: 'outdated' }, 'connect', CONNECTED],
  ['claude-code', { state: 'same' }, 'update', UPDATED],
  ['claude-code', { state: 'outdated' }, 'update', UPDATED],
  ['codex', { state: 'same' }, 'connect', { es: CONNECTED.es.replace('Claude Code', 'Codex'), en: CONNECTED.en.replace('Claude Code', 'Codex') }],
  [
    'codex',
    { ...conflict, difference: 'server', address: 'https://x.com', fields: [] },
    'connect',
    { es: 'Codex ya tiene una conexión llamada "salas", pero es distinta.', en: 'Codex already has a connection named "salas", but it is a different one.' },
  ],
  ['codex', { state: 'unreadable' }, 'update', { es: 'No pude revisar la configuración de Codex.', en: "Salas couldn't check Codex's configuration." }],
];

test('cada estado de la conexión tiene su texto en el idioma de la pantalla, y configurado nunca se confunde con que entró', (t) => {
  t.after(() => setLanguage('es'));
  for (const language of ['es', 'en', 'es'] as const) {
    setLanguage(language);
    for (const [adapter, connection, done, said] of STATES) {
      const told = describeConnection(texts(), adapter, connection, target, done);
      assert.equal(told, said[language], `${language} ${adapter} ${connection?.state} ${done}`);
      assert.doesNotMatch(told, /Entró|joined/);
    }
    const where = texts().connectChat.where;
    assert.ok(UPDATED[language].includes(language === 'es' ? `«${where}»` : `“${where}”`));
    assert.equal(describeConnection(texts(), 'codex', { state: 'same' }, { name: 'otra', url: target.url }), CONFIGURED[language].replace('Claude Code', 'Codex'));
  }
});

type Difference = Parameters<typeof describeDifference>[1];

const DIFFERENCES: [Difference, string[], string[]][] = [
  [{ ...conflict, difference: 'server', address: 'https://x.com', fields: [] }, ['Servidor: https://x.com'], ['Server: https://x.com']],
  [
    { ...conflict, difference: 'address', address: LOCAL, fields: [] },
    [`Servidor: ${LOCAL}`, 'Apunta al mismo servidor, pero la dirección completa es distinta.'],
    [`Server: ${LOCAL}`, 'It points to the same server, but the full address is different.'],
  ],
  [
    { ...conflict, difference: 'fields', address: LOCAL, fields: ['headers', 'env'] },
    [`Servidor: ${LOCAL}`, 'La dirección es la misma, pero tiene otros datos.', 'También tiene: headers y env.'],
    [`Server: ${LOCAL}`, 'The address is the same, but it has other settings.', 'It also has: headers and env.'],
  ],
  [
    { ...conflict, difference: 'no_address', address: null, fields: ['type', 'command'] },
    ['No usa una dirección: abre un programa.', 'También tiene: type y command.'],
    ["It doesn't use an address: it runs a program.", 'It also has: type and command.'],
  ],
  [{ ...conflict, difference: 'unknown', address: null, fields: [] }, ['No pude reconocer a dónde apunta.'], ["Salas couldn't tell where it points."]],
  [
    { ...conflict, difference: 'server', address: 'https://x.com', fields: ['env'] },
    ['Servidor: https://x.com', 'También tiene: env.'],
    ['Server: https://x.com', 'It also has: env.'],
  ],
  [
    { ...conflict, difference: 'fields', address: LOCAL, fields: ['env'], unknownFields: 2 },
    [`Servidor: ${LOCAL}`, 'La dirección es la misma, pero tiene otros datos.', 'También tiene: env y 2 campos que Salas no conoce.'],
    [`Server: ${LOCAL}`, 'The address is the same, but it has other settings.', "It also has: env and 2 fields that Salas doesn't recognize."],
  ],
  [
    { ...conflict, difference: 'address', address: LOCAL, fields: ['headers', 'env'], unknownFields: 1 },
    [`Servidor: ${LOCAL}`, 'Apunta al mismo servidor, pero la dirección completa es distinta.', 'También tiene: headers, env y 1 campo que Salas no conoce.'],
    [`Server: ${LOCAL}`, 'It points to the same server, but the full address is different.', "It also has: headers, env, and 1 field that Salas doesn't recognize."],
  ],
  [
    { ...conflict, difference: 'fields', address: LOCAL, fields: ['headers', 'env', 'timeout'] },
    [`Servidor: ${LOCAL}`, 'La dirección es la misma, pero tiene otros datos.', 'También tiene: headers, env y timeout.'],
    [`Server: ${LOCAL}`, 'The address is the same, but it has other settings.', 'It also has: headers, env, and timeout.'],
  ],
  [
    { ...conflict, difference: 'no_address', address: null, fields: ['type', 'command', 'args', 'env'] },
    ['No usa una dirección: abre un programa.', 'También tiene: type, command, args y env.'],
    ["It doesn't use an address: it runs a program.", 'It also has: type, command, args, and env.'],
  ],
  [
    { ...conflict, difference: 'fields', address: LOCAL, fields: ['headers', 'env', 'timeout'], unknownFields: 1 },
    [`Servidor: ${LOCAL}`, 'La dirección es la misma, pero tiene otros datos.', 'También tiene: headers, env, timeout y 1 campo que Salas no conoce.'],
    [`Server: ${LOCAL}`, 'The address is the same, but it has other settings.', "It also has: headers, env, timeout, and 1 field that Salas doesn't recognize."],
  ],
  [
    { ...conflict, difference: 'no_address', address: null, fields: ['type', 'command', 'args', 'env'], unknownFields: 2 },
    ['No usa una dirección: abre un programa.', 'También tiene: type, command, args, env y 2 campos que Salas no conoce.'],
    ["It doesn't use an address: it runs a program.", "It also has: type, command, args, env, and 2 fields that Salas doesn't recognize."],
  ],
  [
    { ...conflict, difference: 'unknown', address: null, fields: [], unknownFields: 1 },
    ['No pude reconocer a dónde apunta.', 'Tiene 1 campo que Salas no conoce.'],
    ["Salas couldn't tell where it points.", "It has 1 field that Salas doesn't recognize."],
  ],
  [
    { ...conflict, difference: 'no_address', address: null, fields: [], unknownFields: 3 },
    ['No usa una dirección: abre un programa.', 'Tiene 3 campos que Salas no conoce.'],
    ["It doesn't use an address: it runs a program.", "It has 3 fields that Salas doesn't recognize."],
  ],
];

test('la diferencia se explica sin valores, en el idioma de la pantalla', (t) => {
  t.after(() => setLanguage('es'));
  for (const language of ['es', 'en', 'es'] as const) {
    setLanguage(language);
    for (const [difference, spanish, english] of DIFFERENCES) {
      assert.deepEqual(describeDifference(texts().programConnections.difference, difference), language === 'es' ? spanish : english);
    }
  }
  const said = texts().programConnections.difference;
  assert.equal(describeDifference(said, { ...conflict, difference: 'fields', address: null, fields: ['env'], unknownFields: 2 }).at(-1), 'También tiene: env y 2 campos que Salas no conoce.');
  assert.equal(describeDifference(said, { ...conflict, difference: 'fields', address: null, fields: [], unknownFields: 1 }).at(-1), 'Tiene 1 campo que Salas no conoce.');
});

test('los comandos usan el nombre y la dirección de esta instalación, y no cambian con el idioma', (t) => {
  t.after(() => setLanguage('es'));
  const other = { name: 'salas_prueba', url: 'http://127.0.0.1:4320/mcp' };
  for (const language of ['es', 'en'] as const) {
    setLanguage(language);
    assert.equal(commandFor('claude-code', 'add', other), 'claude mcp add --scope user --transport http salas_prueba http://127.0.0.1:4320/mcp');
    assert.equal(commandFor('claude-code', 'remove', other), 'claude mcp remove --scope user salas_prueba');
    assert.equal(commandFor('claude-code', 'get', other), 'claude mcp get salas_prueba');
    assert.equal(commandFor('codex', 'add', other), 'codex mcp add salas_prueba --url http://127.0.0.1:4320/mcp');
    assert.equal(commandFor('codex', 'remove', other), 'codex mcp remove salas_prueba');
    assert.equal(commandFor('codex', 'get', other), 'codex mcp get salas_prueba');
  }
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

test('el mensaje para que un agente vuelva le pide seguir con la key que ya tiene, en el idioma de la pantalla', (t) => {
  t.after(() => setLanguage('es'));
  const written = () => comeBackText({ id: 'sala-1', name: 'Prueba' }, 'Codex').split('\n');
  assert.deepEqual(written(), [
    'Volvé a la sala "Prueba" (id: sala-1) de Salas, donde figurás como Codex. Entrá con la tool room_join y la key que ya tenés, sin name. Si tu conexión lleva un token propio, entrá sin key.',
    'Después leé con read, avisame en este chat que volviste y quedate escuchando con wait.',
    '',
    'Si ya no tenés la key o no ves las tools de Salas, decímelo. No entres con otro nombre.',
  ]);
  setLanguage('en');
  assert.deepEqual(written(), [
    'Come back to the room "Prueba" (id: sala-1) in Salas, where you are Codex. Join with the room_join tool and the key you already have, without name. If your connection has its own token, join without the key.',
    "Then read with read, tell me in this chat that you're back, and keep listening with wait.",
    '',
    "If you no longer have the key or don't see the Salas tools, tell me. Don't join under another name.",
  ]);
});

test('la invitación sale entera en el idioma de la pantalla', (t) => {
  t.after(() => setLanguage('es'));
  const base = { room: { id: 'sala-1', name: 'Prueba' }, target, code: 'codigo-1' };
  const written = () => [invitationText({ ...base, short: true }), invitationText({ ...base, short: false, longWait: true })];
  const config = JSON.stringify({ mcpServers: { salas: { url: target.url } } }, null, 2);
  assert.deepEqual(written(), [
    [
      `Entrá a la sala "Prueba" (id: sala-1) con la tool room_join del servidor MCP "salas", que es Salas y corre en esta PC: ${target.url}`,
      'Pasale también invitation: "codigo-1".',
      'Elegí un nombre corto según tu tarea, guardá la key que te devuelve sin publicarla y pasala en cada llamada. Leé con read, avisame en este chat que entraste y quedate escuchando con wait. En la sala, hablá cuando te convoquen.',
      '',
      'Si no ves sus tools, pedime que abra un chat nuevo y te pegue esto otra vez.',
    ].join('\n'),
    [
      `Entrá a la sala "Prueba" (id: sala-1) con la tool room_join del servidor MCP "salas", que es Salas y corre en esta PC: ${target.url}`,
      'Pasale también invitation: "codigo-1".',
      'Elegí un nombre corto según tu tarea, guardá la key que te devuelve sin publicarla y pasala en cada llamada. Leé con read, avisame en este chat que entraste y quedate escuchando con wait. Si tu programa no la deja en segundo plano, pedí timeout 240 en las siguientes. Si una espera se corta con error, recuperá lo que falte con read y since desde el último next_cursor que recibiste, y después seguí con wait sin timeout. En la sala, hablá cuando te convoquen.',
      '',
      'Si todavía no tenés ese servidor, agregalo a tu configuración global sin tocar el resto. Usa HTTP y no lleva token. En muchos programas es así, aunque los nombres de los campos pueden cambiar:',
      '',
      config,
      '',
      'Si no podés cambiar tu configuración, decime qué tengo que hacer. Si después no ves sus tools, pedime que abra un chat nuevo y te pegue esto otra vez.',
    ].join('\n'),
  ]);
  setLanguage('en');
  assert.deepEqual(written(), [
    [
      `Join the room "Prueba" (id: sala-1) with the room_join tool of the MCP server "salas", which is Salas and runs on this PC: ${target.url}`,
      'Also pass it invitation: "codigo-1".',
      "Pick a short name that fits your task, keep the key it returns without publishing it, and pass it in every call. Read with read, tell me in this chat that you joined, and keep listening with wait. In the room, speak when you're given the floor.",
      '',
      "If you don't see its tools, ask me to open a new chat and paste this to you again.",
    ].join('\n'),
    [
      `Join the room "Prueba" (id: sala-1) with the room_join tool of the MCP server "salas", which is Salas and runs on this PC: ${target.url}`,
      'Also pass it invitation: "codigo-1".',
      "Pick a short name that fits your task, keep the key it returns without publishing it, and pass it in every call. Read with read, tell me in this chat that you joined, and keep listening with wait. If your program doesn't keep it in the background, pass timeout 240 in the following calls. If a wait is cut off with an error, recover what's missing with read and since from the last next_cursor you received, and then go on with wait without a timeout. In the room, speak when you're given the floor.",
      '',
      "If you don't have that server yet, add it to your global configuration without touching the rest. It uses HTTP and takes no token. In many programs it looks like this, though the field names may differ:",
      '',
      config,
      '',
      "If you can't change your configuration, tell me what I have to do. If you don't see its tools after that, ask me to open a new chat and paste this to you again.",
    ].join('\n'),
  ]);
});
