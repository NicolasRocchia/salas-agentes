import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noReplyNote, passNote } from '../src/shared/passes.ts';
import type { EventType, RoomEvent } from '../src/shared/types.ts';
import { daysOf } from '../src/web/days.ts';
import { foldsOf } from '../src/web/folds.ts';
import { groupPasses, isUnanswered, lastOwnSeq, passOf, receiptsOf } from '../src/web/notices.ts';

let seq = 0;
const event = (type: EventType, author: string, fields: Partial<RoomEvent> = {}): RoomEvent => ({
  seq: ++seq,
  roomId: 'sala',
  type,
  author,
  authorName: author === 'human' ? 'Nico' : author,
  body: null,
  mentions: [],
  attachments: [],
  document: null,
  turn: null,
  blind: false,
  unsent: false,
  repoFiles: [],
  repoChanged: [],
  readsRepo: false,
  metasala: null,
  direct: false,
  raise: null,
  called: [],
  ask: null,
  via: null,
  createdAt: '2026-12-18T12:00:00.000Z',
  ...fields,
});
const end = (fields: Partial<RoomEvent>) => event('turn_end', 'system', fields);
const says = (author: string, body: string) => event('message', author, { body });
const nico = (body: string, called: string[]) => event('message', 'human', { body, called });

test('un pase se reconoce por su dato aunque el texto cambie, y se junta con los de antes', () => {
  const withData = end({ body: 'Ana passed: nothing to add.', notice: { code: 'turn_passed', name: 'Ana' } });
  const before = end({ body: passNote('Beto') });
  assert.equal(passOf(withData), 'Ana');
  assert.equal(passOf(before), 'Beto');
  const notices = groupPasses([withData, before]);
  assert.deepEqual([notices.get(withData.seq), notices.get(before.seq)], [null, 'Ana y Beto pasaron: no tienen nada que agregar.']);
});

test('si el aviso trae su dato, el texto no decide', () => {
  const unanswered = end({ body: passNote('Ana'), notice: { code: 'turn_unanswered', name: 'Ana' } });
  assert.equal(passOf(unanswered), null);
  assert.equal(isUnanswered(unanswered), true);
  const passed = end({ body: noReplyNote('Ana'), notice: { code: 'turn_passed', name: 'Ana' } });
  assert.equal(passOf(passed), 'Ana');
  assert.equal(isUnanswered(passed), false);
});

test('sin dato, un pase y un turno sin respuesta se siguen leyendo por su frase, y solo en el cierre de un turno', () => {
  assert.equal(isUnanswered(end({ body: noReplyNote('Ana') })), true);
  assert.equal(isUnanswered(end({ body: 'Cortaste el turno de Ana.' })), false);
  assert.equal(isUnanswered(says('Ana', noReplyNote('Ana'))), false);
  assert.equal(passOf(says('Ana', passNote('Ana'))), null);
});

test('un pase y un turno sin respuesta con dato se pliegan como los de antes', () => {
  const folds = (inside: RoomEvent): number => {
    const events = [nico('hola', ['Ana']), says('Ana', 'uno'), says('Ana', 'dos'), inside, says('Ana', 'tres'), says('Ana', 'cuatro'), says('Ana', 'cinco'), nico('sigan', ['Ana'])];
    const notices = groupPasses(events);
    return new Set(foldsOf(events, notices, daysOf(events, notices), lastOwnSeq(events)).values()).size;
  };
  assert.equal(folds(end({ body: 'Beto passed: nothing to add.', notice: { code: 'turn_passed', name: 'Beto' } })), 1);
  assert.equal(folds(end({ body: 'Beto ended the turn without replying.', notice: { code: 'turn_unanswered', name: 'Beto' } })), 1);
  assert.equal(folds(end({ body: 'Beto passed: nothing to add.' })), 0);
});

test('el recibo toma el mensaje de commit del dato y, en lo de antes, del texto', () => {
  const turn = { id: 't1', agentId: 'Ana' };
  const commitOf = (request: Partial<RoomEvent>): string | null | undefined => {
    const events = [event('turn_start', 'system', { turn }), event('commit_request', 'Ana', request), end({ turn })];
    return receiptsOf(events).receipts.get(events[2]!.seq)?.commit;
  };
  const message = 'fix: vence a la hora\n\nAntes no vencía.\n\nOtro párrafo.';
  assert.equal(commitOf({ body: 'Ana proposed a commit.', notice: { code: 'commit_requested', name: 'Ana', message } }), message);
  assert.equal(commitOf({ body: `Ana propuso commitear los cambios con este mensaje:\n\n${message}` }), message);
});
