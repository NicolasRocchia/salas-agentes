import assert from 'node:assert/strict';
import { mentionedKeys } from '../src/shared/names.ts';
import { test } from 'node:test';
import { passNote } from '../src/shared/passes.ts';
import type { EventType, RoomEvent } from '../src/shared/types.ts';
import { freeName, type Names } from '../src/web/agentNames.ts';
import { initialsByName, initialsOf } from '../src/web/initials.ts';
import { groupPasses, lastOwnSeq } from '../src/web/notices.ts';
import { firstNewSeq, isForYou, lastShownSeq, unreadOf } from '../src/web/unread.ts';

let seq = 0;
const event = (type: EventType, authorName: string, fields: Partial<RoomEvent> = {}): RoomEvent => ({
  seq: ++seq,
  roomId: 'sala',
  type,
  author: authorName,
  authorName,
  authorColor: null,
  body: null,
  mentions: [],
  attachments: [],
  document: null,
  turn: null,
  blind: false,
  repoFiles: [],
  repoChanged: [],
  readsRepo: false,
  called: [],
  ask: null,
  via: null,
  createdAt: '2026-12-18T12:00:00.000Z',
  ...fields,
});
const pass = (name: string, fields: Partial<RoomEvent> = {}) => event('turn_end', name, { body: passNote(name), ...fields });
const shown = (events: RoomEvent[]) => {
  const notices = groupPasses(events);
  return events.filter(({ seq }) => notices.has(seq)).map(({ seq }) => notices.get(seq));
};

test('un solo aviso de pase queda como llegó', () => {
  assert.deepEqual(shown([event('message', 'Nico', { body: 'hola' }), pass('Claude')]), []);
});

test('los pases seguidos se juntan en el último', () => {
  assert.deepEqual(shown([pass('Claude'), pass('Visual')]), [null, 'Claude y Visual pasaron: no tienen nada que agregar.']);
  assert.deepEqual(shown([pass('Claude'), pass('Visual'), pass('DM')]), [
    null,
    null,
    'Claude, Visual y DM pasaron: no tienen nada que agregar.',
  ]);
});

test('lo que no se muestra no corta el grupo', () => {
  const events = [pass('Claude'), event('turn_start', 'Visual'), event('turn_end', 'Visual'), pass('Visual')];
  assert.deepEqual(shown(events), [null, 'Claude y Visual pasaron: no tienen nada que agregar.']);
});

test('un mensaje, un error o un aviso en el medio cortan el grupo', () => {
  for (const between of [
    event('message', 'Nico', { body: 'sigan' }),
    event('error', 'Claude', { body: 'falló' }),
    event('notice', 'Salas', { body: 'La sala se pausó.' }),
    event('turn_end', 'DM', { repoFiles: ['README.md'] }),
  ]) {
    assert.deepEqual(shown([pass('Claude'), between, pass('Visual')]), []);
  }
});

test('un pase con archivos consultados entra al grupo', () => {
  assert.deepEqual(shown([pass('Claude', { repoFiles: ['README.md'] }), pass('Visual')]), [
    null,
    'Claude y Visual pasaron: no tienen nada que agregar.',
  ]);
});

test('el mismo agente dos veces seguidas se nombra una sola', () => {
  assert.deepEqual(shown([pass('Claude'), pass('Claude')]), [null, 'Claude pasó: no tiene nada que agregar.']);
});

test('solo cuenta como pase el cierre de un turno', () => {
  assert.deepEqual(shown([event('message', 'Claude', { body: passNote('Claude') }), pass('Visual')]), []);
});

test('las iniciales no se repiten entre nombres parecidos', () => {
  const initials = initialsByName(['Claude', 'Claude-Code', 'Claude-2', 'Clara', 'Nico', 'DM', 'Visual', 'Vigia']);
  assert.deepEqual([...initials.values()], ['Cl', 'CC', 'C2', 'Ca', 'Ni', 'Dm', 'Vi', 'Vg']);
  assert.equal(new Set(initials.values()).size, initials.size);
});

test('las iniciales de un nombre de una letra, vacío o con más repetidos que opciones', () => {
  assert.equal(initialsOf('A'), 'A');
  assert.equal(initialsOf('---'), '?');
  assert.equal(initialsOf('ñandú'), 'Ña');
  assert.deepEqual([...initialsByName(['Ab', 'ab', 'AB']).values()], ['Ab', 'A', 'Ab']);
});

test('solo se pliega lo anterior al último mensaje propio', () => {
  const human = (body: string) => event('message', 'Nico', { author: 'human', body });
  const agent = (body: string) => event('message', 'Claude', { body });
  assert.equal(lastOwnSeq([agent('hola'), event('join', 'Claude')]), 0);
  const [first, reply, last, after] = [human('uno'), agent('dos'), human('tres'), agent('cuatro')];
  const upTo = lastOwnSeq([first, reply, last, after]);
  assert.equal(upTo, last.seq);
  assert.deepEqual([first, reply, last, after].map(({ seq }) => seq < upTo), [true, true, false, false]);
});

test('el nombre propuesto para un agente está libre en toda la app', () => {
  const inRoom = (...names: string[]) => ({ participants: names.map((name) => ({ name })) }) as Names['room'];
  const free = (names: Partial<Names>, adapter: 'claude-code' | 'codex' = 'claude-code') =>
    freeName({ room: inRoom(), elsewhere: [], rejected: [], ...names }, adapter);
  assert.equal(free({}), 'Claude');
  assert.equal(free({}, 'codex'), 'Codex');
  assert.equal(free({ room: inRoom('claude') }), 'Claude-2');
  assert.equal(free({ room: inRoom('Claude', 'Claude-2') }), 'Claude-3');
  assert.equal(free({ elsewhere: [{ name: 'Claude', adapter: 'claude-code' }] }), 'Claude');
  assert.equal(free({ elsewhere: [{ name: 'Claude', adapter: 'external' }] }), 'Claude-2');
  assert.equal(free({ rejected: ['Claude'] }), 'Claude-2');
  assert.equal(free({ room: inRoom('Claude'), elsewhere: [{ name: 'Claude-2', adapter: 'codex' }], rejected: ['CLAUDE-3'] }), 'Claude-4');
});

test('una sala tiene novedades si un agente escribió después de lo último leído', () => {
  const room = { lastMessageSeq: 12, lastMentionSeq: 8 };
  assert.equal(unreadOf(room, undefined), null);
  assert.equal(unreadOf(room, 12), null);
  assert.equal(unreadOf(room, 9), 'new');
  assert.equal(unreadOf(room, 7), 'mention');
  assert.equal(unreadOf({ lastMessageSeq: 0, lastMentionSeq: 0 }, 0), null);
});

test('la línea de novedades va antes del primer mensaje de un agente sin leer', () => {
  const human = (body: string) => event('message', 'Nico', { author: 'human', body });
  const agent = (body: string) => event('message', 'Claude', { body });
  const [own, old, joined, fresh, later] = [human('uno'), agent('dos'), event('join', 'Visual'), agent('tres'), agent('cuatro')];
  const events = [own, old, joined, fresh, later];
  assert.equal(firstNewSeq(events, old.seq, own.seq), fresh.seq);
  assert.equal(firstNewSeq(events, null, own.seq), null);
  assert.equal(firstNewSeq(events, later.seq, own.seq), null);
  const answer = human('cinco');
  assert.equal(firstNewSeq([...events, answer], old.seq, answer.seq), null);
  const reply = agent('seis');
  assert.equal(firstNewSeq([...events, answer, reply], later.seq, answer.seq), reply.seq);
  assert.equal(firstNewSeq([...events, answer, reply], old.seq, answer.seq), null);
});

test('un mensaje es para vos si te nombra y todavía no respondiste', () => {
  const mention = event('message', 'Claude', { body: '@Nico', mentions: ['human'] });
  assert.equal(isForYou(mention, mention.seq - 1), true);
  assert.equal(isForYou(mention, mention.seq + 1), false);
  assert.equal(isForYou(event('message', 'Claude', { body: 'hola', mentions: ['otro'] }), 0), false);
  assert.equal(isForYou(event('message', 'Nico', { author: 'human', mentions: ['human'] }), 0), false);
  assert.equal(isForYou(event('notice', 'Salas', { mentions: ['human'] }), 0), false);
});

test('solo se da por leído lo que ya está en pantalla', () => {
  assert.equal(lastShownSeq(undefined), null);
  assert.equal(lastShownSeq([event('message', 'Nico', { author: 'human', body: 'hola' }), event('join', 'Claude')]), null);
  const shown = event('message', 'Claude', { body: 'acá' });
  assert.equal(lastShownSeq([shown, event('notice', 'Salas', { body: 'aviso' })]), shown.seq);
});

test('lo escrito dentro de código no menciona a nadie', () => {
  const none = [
    'Usá `@Ana` acá',
    '``@Ana ` sigue``',
    '```ts\n@Ana()\nclass A {}\n```',
    '~~~\n@Ana\n~~~',
    '```\n@Ana\nsin cerrar',
    '````\n```\n@Ana\n```\n````',
    '   ```\n@Ana\n   ```',
    '`uno\n@Ana dos`',
    '> ~~~\n> @Ana\n> ~~~',
    '> ```\n> @Ana',
    '```\r\n@Ana\r\n```',
  ];
  for (const body of none) assert.deepEqual(mentionedKeys(body), [], body);
  const some = [
    '@Ana, mirá `esto`',
    '`código` y @Ana',
    'sin cerrar ` @Ana',
    '``dos` @Ana',
    '```ts\nx\n```\n@Ana',
    '`uno\n\n@Ana dos`',
    '~~~\nx\n~~~ no cierra\n~~~\n@Ana',
    '`uno\r\n\r\n@Ana dos`',
    '\\` @Ana \\`',
    '> ```\n> x\n@Ana',
  ];
  assert.deepEqual(mentionedKeys('texto ``` @Ana ``` más'), []);
  for (const body of some) assert.deepEqual(mentionedKeys(body), ['ana'], body);
});
