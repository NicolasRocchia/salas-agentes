import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EventType, RoomEvent } from '../src/shared/types.ts';
import { hasNew, isLinked, lookedAt, readUpTo, viewsOf } from '../src/web/metasala.ts';
import { pendingKeys, rowSummary, summarize, yourTurnOf } from '../src/web/yourTurn.ts';

let seq = 0;
const event = (type: EventType, author: string, fields: Partial<RoomEvent> = {}): RoomEvent => ({
  seq: ++seq,
  roomId: 'sala',
  type,
  author,
  authorName: author,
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
  createdAt: '2026-12-21T12:00:00.000Z',
  ...fields,
});
const lowered = (voice: string, echoOf: number | null = null) =>
  event('message', 'vinculo', { metasala: { voice, own: echoOf !== null, echoOf } });
const seqs = (events: RoomEvent[]) => events.map((each) => each.seq);

test('una sala pertenece a una mesa si tiene un invitado que convoca', () => {
  const agent = { id: 'a', name: 'Agente', adapter: 'external' } as const;
  assert.equal(isLinked({ participants: [agent, { ...agent, id: 'g', guest: true }] as never }), false);
  assert.equal(isLinked({ participants: [agent, { ...agent, id: 'g', guest: true, convenes: true }] as never }), true);
});

test('lo que baja se ve solo en la mesa, y lo que la persona manda espera ahí hasta que vuelve', () => {
  seq = 0;
  const own = event('message', 'human');
  const fromAna = lowered('Equipo-Ana');
  const answer = event('message', 'agente');
  const proposal = event('raise_request', 'agente', { body: 'SQLite' });
  const approved = event('raise', 'human', { body: 'SQLite', raise: { request: proposal.seq, edited: false } });
  const direct = event('raise', 'human', { body: 'Hablo yo', raise: { request: null, edited: false } });
  const pendingProposal = event('raise_request', 'agente', { body: 'El jueves' });

  const waiting = viewsOf([own, fromAna, answer, proposal, approved, direct, pendingProposal], 0);
  assert.deepEqual(seqs(waiting.room), seqs([own, answer, proposal, approved, pendingProposal]));
  assert.deepEqual(seqs(waiting.metasala), seqs([fromAna, approved, direct]));

  const echoes = [lowered('Equipo-Nico', approved.seq), lowered('Equipo-Nico', direct.seq)];
  const arrived = viewsOf([own, fromAna, answer, proposal, approved, direct, pendingProposal, ...echoes], 0);
  assert.deepEqual(seqs(arrived.metasala), seqs([fromAna, ...echoes]));
  assert.deepEqual(seqs(arrived.room), seqs(waiting.room));
});

test('la lectura de la sala no pasa por encima de lo que falta ver en la otra pestaña', () => {
  seq = 0;
  const first = event('message', 'agente');
  const fromAna = lowered('Equipo-Ana');
  const second = event('message', 'agente');
  const views = viewsOf([first, fromAna, second], 0);

  assert.equal(readUpTo(views, { room: second.seq, metasala: 0 }), first.seq);
  assert.equal(hasNew(views.metasala, 0), true);
  assert.equal(readUpTo(views, { room: second.seq, metasala: fromAna.seq }), second.seq);
  assert.equal(readUpTo(views, { room: 0, metasala: fromAna.seq }), null);
  assert.equal(hasNew(views.metasala, fromAna.seq), false);
});

test('lo que se leyó en la sala antes de entrar a una mesa sigue visto después', () => {
  seq = 0;
  const first = event('message', 'agente');
  const second = event('message', 'agente');
  const unlinked = lookedAt(null, 'room', { room: 0, metasala: 0 }, second.seq);
  assert.deepEqual(unlinked, { seen: { room: second.seq, metasala: 0 }, read: second.seq });

  const fromAna = lowered('Equipo-Ana');
  const views = viewsOf([first, second, fromAna], second.seq);
  assert.equal(hasNew(views.room, unlinked.seen.room), false);
  assert.deepEqual(lookedAt(views, 'metasala', unlinked.seen, fromAna.seq), { seen: { room: second.seq, metasala: fromAna.seq }, read: fromAna.seq });

  const same = { room: second.seq, metasala: fromAna.seq };
  assert.equal(lookedAt(views, 'room', same, first.seq).seen, same);
});

test('una propuesta del vocero cuenta entre lo que espera a la persona', () => {
  const participants = [{ id: 'ana', name: 'Ana' }] as never;
  const raises = [{ seq: 7, agentId: 'ana', text: 'SQLite', at: '' }];
  const room = { participants, asks: [], raises, pendingChanges: 0, changesMark: null, editor: null, turn: null, run: null };
  assert.equal(summarize(yourTurnOf(room)), 'Ana propone mandar a la mesa');
  assert.equal(rowSummary(room), '1\u00a0propuesta');
  assert.deepEqual(pendingKeys(yourTurnOf(room)), ['mesa-7']);
  assert.equal(summarize(yourTurnOf({ ...room, raises: [...raises, { ...raises[0]!, seq: 9 }] })), '2 propuestas para la mesa');
  assert.equal(rowSummary({ ...room, raises: [] }), null);
});

test('lo que se dijo en una mesa anterior no aparece en la mesa actual', () => {
  seq = 0;
  const before = lowered('Equipo-Viejo');
  const unanswered = event('raise', 'human', { body: 'Nunca volvió', raise: { request: null, edited: false } });
  const joined = event('join', 'mesa');
  const now = lowered('Equipo-Ana');
  const sent = event('raise', 'human', { body: 'Hola', raise: { request: null, edited: false } });

  const views = viewsOf([before, unanswered, joined, now, sent], joined.seq);
  assert.deepEqual(seqs(views.metasala), seqs([now, sent]));
  assert.deepEqual(seqs(views.room), seqs([joined]));
});
