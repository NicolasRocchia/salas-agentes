import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noReplyNote, passNote } from '../src/shared/passes.ts';
import { setLanguage } from '../src/shared/texts/index.ts';
import type { EventType, RoomEvent } from '../src/shared/types.ts';
import { daysOf } from '../src/web/days.ts';
import { describeFold, foldsOf, type Fold } from '../src/web/folds.ts';
import { groupPasses, isAttached, lastOwnSeq, noticesOf } from '../src/web/notices.ts';

let seq = 0;
const event = (type: EventType, author: string, body: string, fields: Partial<RoomEvent> = {}): RoomEvent => ({
  seq: ++seq,
  roomId: 'sala',
  type,
  author,
  authorName: author === 'human' ? 'Nico' : author,
  body,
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
const nico = (body: string, called: string[], fields: Partial<RoomEvent> = {}) => event('message', 'human', body, { called, ...fields });
const says = (body: string, fields: Partial<RoomEvent> = {}) => event('message', body.replace(/\d+$/, ''), body, fields);
const edit = (author: string) => event('doc_patch', author, `edición de ${author}`, { document: { version: 1, section: 'Plan' } });
const pass = (author: string) => event('turn_end', author, passNote(author));
const run = (from: number, to: number, fields: Partial<RoomEvent> = {}) =>
  Array.from({ length: to - from + 1 }, (_, index) => says(`Ana${from + index}`, fields));

function foldsIn(events: RoomEvent[]) {
  const notices = groupPasses(events);
  return foldsOf(events, notices, daysOf(events, notices), lastOwnSeq(events));
}

function folded(events: RoomEvent[]): string[][] {
  const folds = foldsIn(events);
  const groups = new Map<number, string[]>();
  for (const { seq, body } of events) {
    const fold = folds.get(seq);
    if (fold) groups.set(fold.start, [...(groups.get(fold.start) ?? []), body!]);
  }
  return [...groups.values()];
}

test('entre dos mensajes tuyos quedan a la vista el primero y el último de cada agente que convocaste', () => {
  const events = [
    nico('hola', ['Ana', 'Beto']),
    ...['Ana1', 'Beto1', 'Ana2', 'Beto2', 'Ana3', 'Beto3', 'Ana4', 'Beto4'].map((body) => says(body)),
    nico('sigan', ['Ana', 'Beto']),
  ];
  assert.deepEqual(folded(events), [['Ana2', 'Beto2', 'Ana3', 'Beto3']]);
});

test('cada mensaje tuyo vuelve a contar a quién convocaste', () => {
  const events = [
    nico('hola', ['Ana']),
    ...run(1, 5),
    nico('ahora vos', ['Beto']),
    ...run(6, 8),
    says('Beto1'),
    says('Beto2'),
    nico('seguí', ['Ana']),
    ...run(9, 13),
    nico('listo', ['Ana']),
  ];
  assert.deepEqual(folded(events), [
    ['Ana2', 'Ana3', 'Ana4'],
    ['Ana6', 'Ana7', 'Ana8'],
    ['Ana10', 'Ana11', 'Ana12'],
  ]);
});

test('lo que no se muestra no corta la tanda', () => {
  const events = [nico('hola', ['Ana']), ...run(1, 2), event('repo_edit', 'Ana', 'src/a.ts'), ...run(3, 5), nico('sigan', ['Ana'])];
  assert.deepEqual(folded(events), [['Ana2', 'Ana3', 'Ana4']]);
});

test('lo que sigue a tu último mensaje no se pliega', () => {
  assert.deepEqual(folded([nico('hola', ['Ana']), ...run(1, 6)]), []);
  assert.deepEqual(folded([...run(1, 6), nico('hola', ['Ana'])]), [['Ana1', 'Ana2', 'Ana3', 'Ana4', 'Ana5', 'Ana6']]);
});

test('hacen falta tres mensajes seguidos para plegar', () => {
  assert.deepEqual(folded([nico('hola', ['Ana']), ...run(1, 4), nico('sigan', ['Ana'])]), []);
  assert.deepEqual(folded([nico('hola', ['Ana']), ...run(1, 5), nico('sigan', ['Ana'])]), [['Ana2', 'Ana3', 'Ana4']]);
});

test('de un agente que no convocaste no queda nada a la vista', () => {
  const events = [nico('hola', ['Ana']), says('Ana1'), says('Beto1'), says('Beto2'), says('Beto3'), says('Ana2'), nico('sigan', ['Ana'])];
  assert.deepEqual(folded(events), [['Beto1', 'Beto2', 'Beto3']]);
});

test('lo que te nombra, un pedido, un error, un ingreso, una pausa, algo aplicado o una respuesta a ciegas cortan la tanda', () => {
  const cuts: [string, () => RoomEvent][] = [
    ['te nombra', () => says('Ana9', { mentions: ['human'] })],
    ['pedido', () => says('Ana9', { ask: 'Revisá el plan' })],
    ['error', () => event('error', 'Ana', 'falló')],
    ['ingreso', () => event('join', 'Ciro', 'entró')],
    ['pausa', () => event('pause', 'system', 'Los agentes llegaron al tope de la ronda: 30.')],
    ['aplicado', () => event('repo_apply', 'human', 'Se aplicaron los cambios de 2 archivos.')],
    ['a ciegas', () => says('Ana9', { blind: true })],
    ['turno cortado', () => event('turn_end', 'system', 'Cortaste el turno de Ana.')],
    ['turno interrumpido', () => event('turn_end', 'system', 'El turno de Ana se interrumpió porque la app se cerró.')],
  ];
  for (const [name, cut] of cuts) {
    const events = [nico('hola', ['Ana']), ...run(1, 3), cut(), ...run(4, 7), nico('sigan', ['Ana'])];
    assert.deepEqual(folded(events), [['Ana4', 'Ana5', 'Ana6']], name);
  }
});

test('el cambio de día corta la tanda', () => {
  const events = [nico('hola', ['Ana']), ...run(1, 3), ...run(4, 7, { createdAt: '2026-12-19T12:00:00.000Z' }), nico('sigan', ['Ana'])];
  assert.deepEqual(folded(events), [['Ana4', 'Ana5', 'Ana6']]);
});

test('las ediciones del documento y los pases van adentro, sin contar como mensajes', () => {
  const events = [nico('hola', ['Ana']), says('Ana1'), edit('Ana'), says('Ana2'), pass('Beto'), ...run(3, 5), nico('sigan', ['Ana'])];
  assert.deepEqual(folded(events), [['edición de Ana', 'Ana2', passNote('Beto'), 'Ana3', 'Ana4']]);
  const [fold] = new Set(foldsIn(events).values());
  assert.equal(fold!.first, events.find(({ body }) => body === 'Ana2')!.seq);
  assert.equal(describeFold(fold!), '3 mensajes de Ana');
  assert.deepEqual(folded([nico('hola', ['Ana']), says('Ana1'), edit('Ana'), edit('Beto'), edit('Ana'), says('Ana2'), nico('sigan', ['Ana'])]), []);
});

test('terminar sin responder y consultar el repo van adentro', () => {
  const ends = [event('turn_end', 'system', noReplyNote('Beto')), event('turn_end', 'system', '', { body: null, repoFiles: ['src/a.ts'] })];
  for (const end of ends) {
    const events = [nico('hola', ['Ana']), ...run(1, 2), end, ...run(3, 5), nico('sigan', ['Ana'])];
    assert.equal(folded(events).length, 1, end.body ?? 'consulta al repo');
  }
});

test('una pregunta a ciegas convoca a quienes responden, con menciones o sin ellas', () => {
  for (const mentions of [[], ['Ana', 'Beto']]) {
    const events = [
      nico('¿qué opinan?', [], { mentions, blind: true }),
      says('Ana1', { blind: true }),
      says('Beto1', { blind: true }),
      ...['Ana2', 'Beto2', 'Ana3', 'Beto3', 'Ana4', 'Beto4'].map((body) => says(body)),
      nico('sigan', ['Ana', 'Beto']),
    ];
    assert.deepEqual(folded(events), [['Ana2', 'Beto2', 'Ana3', 'Beto3']], `menciones: ${mentions.length}`);
  }
});

test('un mensaje de una versión anterior, sin convocados, toma las menciones', () => {
  const events = [nico('@Ana hola', [], { mentions: ['Ana'] }), ...run(1, 5), nico('sigan', [])];
  assert.deepEqual(folded(events), [['Ana2', 'Ana3', 'Ana4']]);
});

test('la línea nombra a los agentes si son tres o menos', () => {
  const fold = { start: 1, first: 1, messages: 14 };
  assert.equal(describeFold({ ...fold, names: ['Ana'] }), '14 mensajes de Ana');
  assert.equal(describeFold({ ...fold, names: ['Ana', 'Beto', 'Ciro'] }), '14 mensajes de Ana, Beto y Ciro');
  assert.equal(describeFold({ ...fold, names: ['Ana', 'Beto', 'Ciro', 'Dani'] }), '14 mensajes de agentes');
});

const prepared = (setup: NonNullable<Fold['setup']>) => describeFold({ start: 1, first: 1, messages: 0, names: [], setup });

test('la línea de la preparación cuenta cada cosa en singular y en plural', () => {
  assert.equal(prepared({ join: 1, leave: 2, role: 2 }), 'Preparación de la sala: 1 ingreso, 2 salidas y 2 roles');
  assert.equal(prepared({ join: 2, leave: 1, repo: 3, role: 1, rules: 2 }), 'Preparación de la sala: 2 ingresos, 1 salida, el repo, 1 rol y las reglas');
});

test('la línea de una tanda se dice también en inglés', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const fold = { start: 1, first: 1, messages: 14 };
  assert.equal(describeFold({ ...fold, names: ['Ana'] }), '14 messages from Ana');
  assert.equal(describeFold({ ...fold, names: ['Ana', 'Beto', 'Ciro'] }), '14 messages from Ana, Beto, and Ciro');
  assert.equal(describeFold({ ...fold, names: ['Ana', 'Beto', 'Ciro', 'Dani'] }), '14 messages from agents');
  assert.equal(prepared({ join: 1, leave: 2, role: 2 }), 'Room setup: 1 arrival, 2 departures, and 2 roles');
  assert.equal(prepared({ join: 2, leave: 1, repo: 3, role: 1, rules: 2 }), 'Room setup: 2 arrivals, 1 departure, the repo, 1 role, and the rules');
});

const setup = (type: EventType, body: string) => event(type, type === 'join' || type === 'leave' ? body : 'human', body);
const preparation = () => [
  setup('join', 'Ana'),
  setup('join', 'Beto'),
  setup('repo', 'Los agentes pueden leer el repo C:\\repo.'),
  setup('repo', 'Ana edita el repo.'),
  setup('role', 'Rol de Ana: revisa'),
  setup('rules', 'Reglas: responden todos.'),
];

test('los avisos de preparación anteriores a tu último mensaje se pliegan en una línea', () => {
  const events = [...preparation(), nico('hola', ['Ana']), says('Ana1')];
  assert.deepEqual(folded(events), [['Ana', 'Beto', 'Los agentes pueden leer el repo C:\\repo.', 'Ana edita el repo.', 'Rol de Ana: revisa', 'Reglas: responden todos.']]);
  const [fold] = new Set(foldsIn(events).values());
  assert.equal(fold!.first, events[0]!.seq);
  assert.equal(describeFold(fold!), 'Preparación de la sala: 2 ingresos, el repo, 1 rol y las reglas');
});

test('la preparación que todavía no respondiste queda a la vista', () => {
  assert.deepEqual(folded(preparation()), []);
  assert.deepEqual(folded([nico('hola', []), ...preparation()]), []);
});

test('hacen falta tres avisos de preparación seguidos, y un mensaje o cualquier otro aviso los separa', () => {
  const last = nico('sigan', []);
  assert.deepEqual(folded([setup('join', 'Ana'), setup('role', 'Rol de Ana: revisa'), last]), []);
  const cut = [setup('join', 'Ana'), setup('join', 'Beto'), event('pause', 'human', 'La sala quedó en pausa.'), setup('join', 'Caro'), setup('rules', 'Reglas'), last];
  assert.deepEqual(folded(cut), []);
});

test('la preparación y la charla entre agentes no se mezclan en una misma tanda', () => {
  const events = [nico('hola', ['Ana']), ...run(1, 5), setup('join', 'Beto'), setup('join', 'Caro'), setup('leave', 'Caro'), ...run(6, 9), nico('sigan', ['Ana'])];
  assert.deepEqual(folded(events), [['Ana2', 'Ana3', 'Ana4', 'Ana5'], ['Beto', 'Caro', 'Caro'], ['Ana6', 'Ana7', 'Ana8']]);
  const described = [...new Set(foldsIn(events).values())].map(describeFold);
  assert.deepEqual(described, ['4 mensajes de Ana', 'Preparación de la sala: 2 ingresos y 1 salida', '3 mensajes de Ana']);
});

test('un ingreso que todavía espera la palabra no se pliega', () => {
  const events = [...preparation(), nico('hola', ['Ana'])];
  const notices = groupPasses(events);
  const folds = foldsOf(events, notices, daysOf(events, notices), lastOwnSeq(events), { pinned: new Set([events[1]!.seq]) });
  assert.equal(folds.has(events[1]!.seq), false);
  assert.deepEqual([...new Set(folds.values())].map(describeFold), ['Preparación de la sala: el repo, 1 rol y las reglas']);
});

test('un recibo con una propuesta de commit o un pedido de corrida corta la tanda, y el que solo lista archivos va adentro', () => {
  const turn = { id: 't', agentId: 'Ana' };
  const round = (request: RoomEvent[]) => [
    nico('hola', ['Ana']),
    ...run(1, 3),
    event('turn_start', 'system', '', { body: null, turn }),
    ...request,
    says('Ana4'),
    event('turn_end', 'system', '', { body: null, turn, repoFiles: ['src/a.ts'] }),
    ...run(5, 6),
    nico('sigan', ['Ana']),
  ];
  const foldedWithReceipts = (events: RoomEvent[]) => {
    const { notices, receipts } = noticesOf(events);
    const folds = foldsOf(events, notices, daysOf(events, notices, receipts), lastOwnSeq(events), { receipts });
    return [...new Set(folds.values())].map(({ messages }) => messages);
  };
  assert.deepEqual(foldedWithReceipts(round([])), [4]);
  assert.deepEqual(foldedWithReceipts(round([event('run_request', 'Ana', 'Ana pidió correr “npm test”: probar')])), [3]);
});

test('el recibo que quedó a la vista dice de quién es si su mensaje está en una tanda plegada', () => {
  const turn = { id: 't', agentId: 'Ana' };
  const events = [
    nico('hola', ['Ana']),
    ...run(1, 3),
    event('turn_start', 'system', '', { body: null, turn }),
    event('run_request', 'Ana', 'Ana pidió correr “npm test”: probar'),
    says('Ana4'),
    event('turn_end', 'system', '', { body: null, turn }),
    ...run(5, 6),
    nico('sigan', ['Ana']),
  ];
  const { notices, receipts } = noticesOf(events);
  const folds = foldsOf(events, notices, daysOf(events, notices, receipts), lastOwnSeq(events), { receipts });
  const [end, receipt] = [...receipts][0]!;
  assert.equal(folds.has(end), false);
  assert.equal(receipt.attachedTo, events[6]!.seq);
  assert.equal(isAttached(receipt, (seq) => folds.has(seq)), false);
  assert.equal(isAttached(receipt, () => false), true, 'con la tanda abierta vuelve a ir pegado a su mensaje');
  assert.equal(isAttached({ attachedTo: null }, () => false), false);
});
