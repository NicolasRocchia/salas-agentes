import assert from 'node:assert/strict';
import { mentionedKeys } from '../src/shared/names.ts';
import { test } from 'node:test';
import { passNote } from '../src/shared/passes.ts';
import { setLanguage, texts } from '../src/shared/texts/index.ts';
import type { EventType, RoomEvent } from '../src/shared/types.ts';
import { freeName, type Names } from '../src/web/agentNames.ts';
import { waitingNote } from '../src/web/metasala.ts';
import { describeNotice, describeReceipt, groupPasses, lastOwnSeq, noticesOf, receiptsOf } from '../src/web/notices.ts';
import { firstNewSeq, isForYou, lastShownSeq, unreadOf } from '../src/web/unread.ts';

let seq = 0;
const event = (type: EventType, authorName: string, fields: Partial<RoomEvent> = {}): RoomEvent => ({
  seq: ++seq,
  roomId: 'sala',
  type,
  author: authorName,
  authorName,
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

test('el aviso de varios pases junta los nombres como se escribe en cada idioma', (t) => {
  t.after(() => setLanguage('es'));
  const together = [pass('Ana'), pass('Inés')];
  assert.deepEqual(shown(together), [null, 'Ana e Inés pasaron: no tienen nada que agregar.']);
  assert.deepEqual(shown([pass('{names}'), pass('$& y {count}')]), [null, '{names} y $& y {count} pasaron: no tienen nada que agregar.']);
  setLanguage('en');
  assert.deepEqual(shown(together), [null, 'Ana and Inés passed: nothing to add.']);
  assert.deepEqual(shown([pass('Claude'), pass('Visual'), pass('DM')]), [null, null, 'Claude, Visual, and DM passed: nothing to add.']);
  assert.deepEqual(shown([pass('Claude'), pass('Claude')]), [null, 'Claude passed: nothing to add.']);
});

test('los pases se juntan con las frases que recibe quien los pide, aunque después cambie el idioma', (t) => {
  t.after(() => setLanguage('es'));
  const events = [pass('Ana'), pass('Beto')];
  const last = events[1]!.seq;
  setLanguage('en');
  const inEnglish = texts().chat.notices;
  setLanguage('es');
  assert.equal(groupPasses(events, inEnglish).get(last), 'Ana and Beto passed: nothing to add.');
  assert.equal(noticesOf(events, inEnglish).notices.get(last), 'Ana and Beto passed: nothing to add.');
  assert.equal(noticesOf(events).notices.get(last), 'Ana y Beto pasaron: no tienen nada que agregar.');
});

test('solo cuenta como pase el cierre de un turno', () => {
  assert.deepEqual(shown([event('message', 'Claude', { body: passNote('Claude') }), pass('Visual')]), []);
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

test('lo que la sala propone y manda a la mesa se lee como aviso', () => {
  const raise = (request: number | null, edited = false) => event('raise', 'Nico', { body: 'SQLite', raise: { request, edited } });
  assert.deepEqual(
    [event('raise_request', 'Claude', { body: 'SQLite' }), raise(null), raise(7), raise(7, true)].map((item) => describeNotice(item)),
    ['Claude propone mandar a la mesa: SQLite', 'Nico mandó a la mesa: SQLite', 'Nico mandó la propuesta a la mesa.', 'Nico mandó la propuesta a la mesa con cambios: SQLite'],
  );
});

const written = () => {
  const raise = (request: number | null, edited = false) => event('raise', 'Nico', { body: 'SQLite', raise: { request, edited } });
  const edit = (section: string | null) => event('doc_patch', 'Claude', { body: 'Sumé el plan', document: { version: 3, section } });
  return [
    ...[event('raise_request', 'Claude', { body: 'SQLite' }), raise(null), raise(7), raise(7, true)].map((item) => describeNotice(item)),
    waitingNote(raise(null)),
    describeNotice(event('join', 'Claude')),
    describeNotice(event('join', 'Claude', { readsRepo: true })),
    describeNotice(edit(null)),
    describeNotice(edit('Plan')),
    describeNotice(event('pause', 'Nico', { body: 'La sala quedó en pausa.' })),
  ];
};

test('quién entra, qué se edita y lo que espera llegar a la mesa se leen como avisos, y lo que escribe el registro queda como llegó', (t) => {
  assert.deepEqual(written().slice(4), [
    'Esperando que llegue a la mesa: SQLite',
    'Claude entró a la sala',
    'Claude entró a la sala. Puede leer el repo.',
    'Claude editó el documento · versión 3. Sumé el plan',
    'Claude editó la sección Plan · versión 3. Sumé el plan',
    'La sala quedó en pausa.',
  ]);
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.deepEqual(written(), [
    'Claude proposes sending this to the table: SQLite',
    'Nico sent this to the table: SQLite',
    'Nico sent the proposal to the table.',
    'Nico sent the proposal to the table with changes: SQLite',
    'Waiting for this to reach the table: SQLite',
    'Claude joined the room',
    'Claude joined the room. It can read the repo.',
    'Claude edited the document · version 3. Sumé el plan',
    'Claude edited the Plan section · version 3. Sumé el plan',
    'La sala quedó en pausa.',
  ]);
});

test('el recibo cuenta los archivos en singular y en plural, también en inglés', (t) => {
  const did = (read: number, changed: number, asked: boolean) =>
    describeReceipt({ read: Array(read).fill('a.ts'), changed: Array(changed).fill('a.ts'), commit: asked ? 'fix: uno' : null, run: asked ? 'npm test' : null });
  assert.deepEqual(did(1, 2, false), ['leyó 1 archivo', 'cambió 2 archivos en la copia']);
  assert.deepEqual(did(0, 0, false), []);
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.deepEqual(did(2, 1, true), ['read 2 files', 'changed 1 file in the copy', 'proposed a commit', 'asked to run a command']);
  assert.deepEqual(did(1, 2, false), ['read 1 file', 'changed 2 files in the copy']);
});

const turn = { id: 't1', agentId: 'Claude' };
const start = (ref = turn) => event('turn_start', 'system', { turn: ref });
const end = (ref: typeof turn | null = turn, fields: Partial<RoomEvent> = {}) => event('turn_end', 'system', { turn: ref, ...fields });
const proposal = (message: string) => event('commit_request', 'Claude', { body: `Claude propuso commitear los cambios con este mensaje:\n\n${message}` });
const request = event.bind(null, 'run_request', 'Claude', { body: 'Claude pidió correr “npm test”: ver que pase' });

test('lo que un agente hizo con el repo en un turno queda en un recibo, en el cierre del turno', () => {
  const events = [
    event('message', 'Nico', { author: 'human', body: '@Claude arreglalo' }),
    start(),
    event('repo_edit', 'Claude'),
    proposal('fix(cache): vence a la hora\n\nAntes no vencía.'),
    request(),
    event('message', 'Claude', { body: 'Listo.' }),
    end(turn, { repoFiles: ['src/cache.ts', 'test/cache.test.ts'], repoChanged: ['src/cache.ts'] }),
  ];
  const { receipts, absorbed } = receiptsOf(events);
  assert.deepEqual([...receipts], [[events[6]!.seq, {
    agentId: 'Claude',
    name: 'Claude',
    read: ['src/cache.ts', 'test/cache.test.ts'],
    changed: ['src/cache.ts'],
    commit: 'fix(cache): vence a la hora\n\nAntes no vencía.',
    run: 'Claude pidió correr “npm test”: ver que pase',
    attachedTo: events[5]!.seq,
  }]]);
  assert.deepEqual([...absorbed], [events[3]!.seq, events[4]!.seq]);
  assert.deepEqual(describeReceipt(receipts.get(events[6]!.seq)!), ['leyó 2 archivos', 'cambió 1 archivo en la copia', 'propuso un commit', 'pidió correr un comando']);
  // Los dos avisos dejan de verse sueltos, sin tocar el registro.
  const { notices } = noticesOf(events);
  assert.equal(notices.get(events[3]!.seq), null);
  assert.equal(notices.get(events[4]!.seq), null);
});

test('mientras el turno sigue, sus pedidos se ven como avisos', () => {
  const events = [start(), proposal('fix: uno'), request()];
  const { receipts, absorbed } = receiptsOf(events);
  assert.equal(receipts.size, 0);
  assert.equal(absorbed.size, 0);
  assert.equal(noticesOf(events).notices.size, 0);
});

test('un turno que no tocó el repo ni pidió nada no lleva recibo', () => {
  const events = [start(), event('message', 'Claude', { body: 'Hola.' }), end()];
  assert.equal(receiptsOf(events).receipts.size, 0);
});

test('un pedido sin archivos también hace recibo, con la última propuesta del turno', () => {
  const events = [start(), proposal('fix: uno'), proposal('fix: dos'), event('message', 'Claude', { body: 'Propuse el commit.' }), end()];
  const { receipts, absorbed } = receiptsOf(events);
  const receipt = receipts.get(events[4]!.seq)!;
  assert.equal(receipt.commit, 'fix: dos');
  assert.deepEqual(describeReceipt(receipt), ['propuso un commit']);
  assert.deepEqual([...absorbed], [events[2]!.seq]);
});

test('un pedido anterior del mismo turno sigue a la vista: la persona pudo responderlo', () => {
  const events = [
    start(),
    event('run_request', 'Claude', { body: 'Claude pidió correr “npm run lint”: mirar el estilo' }),
    event('run_reject', 'Nico', { author: 'human', body: 'Rechazaste correr “npm run lint”.' }),
    request(),
    event('message', 'Claude', { body: 'Pedí los tests.' }),
    end(),
  ];
  const { receipts, absorbed } = receiptsOf(events);
  assert.deepEqual([...absorbed], [events[3]!.seq]);
  assert.equal(receipts.get(events[5]!.seq)!.run, 'Claude pidió correr “npm test”: ver que pase');
  const { notices } = noticesOf(events);
  assert.deepEqual([notices.has(events[1]!.seq), notices.get(events[3]!.seq)], [false, null]);
});

test('el recibo va pegado al mensaje solo si nada visible quedó en el medio', () => {
  const attached = (between: RoomEvent[], last: Partial<RoomEvent> = { repoFiles: ['a.ts'] }) => {
    const events = [start(), event('message', 'Claude', { body: 'Listo.' }), ...between, end(turn, last)];
    return receiptsOf(events).receipts.get(events.at(-1)!.seq)!.attachedTo === events[1]!.seq;
  };
  assert.equal(attached([]), true);
  assert.equal(attached([event('repo_edit', 'Claude')]), true);
  assert.equal(attached([event('message', 'Nico', { author: 'human', body: 'esperá' })]), false);
  assert.equal(attached([event('error', 'system', { body: 'Falló.', turn })]), false);
  // Sin mensaje en el turno, el recibo tiene que decir de quién es.
  const silent = [start(), request(), end()];
  const receipt = receiptsOf(silent).receipts.get(silent[2]!.seq)!;
  assert.equal(receipt.attachedTo, null);
  assert.equal(receipt.name, 'Claude');
});

test('los pedidos de quien no tiene turnos, o de un turno que no cerró, siguen sueltos', () => {
  const external = [request(), end(null, { repoFiles: ['a.ts'] })];
  assert.equal(receiptsOf(external).absorbed.size, 0);
  assert.equal(receiptsOf(external).receipts.get(external[1]!.seq)!.agentId, null);
  // La app se cerró con el turno abierto: el cierre no dice de qué turno es, y empieza otro.
  const other = { id: 't2', agentId: 'Claude' };
  const lost = [start(), request(), end(null, { body: 'El turno de Claude se interrumpió porque la app se cerró.' }), start(other), event('message', 'Claude', { body: 'Sigo.' }), end(other)];
  const { receipts, absorbed } = receiptsOf(lost);
  assert.equal(receipts.size, 0);
  assert.equal(absorbed.size, 0);
});

test('los pedidos de otro agente durante un turno ajeno no entran en ese recibo', () => {
  const events = [start(), event('run_request', 'Vigia', { body: 'Vigia pidió correr “npm test”: mirar' }), end(turn, { repoFiles: ['a.ts'] })];
  const { receipts, absorbed } = receiptsOf(events);
  assert.equal(receipts.get(events[2]!.seq)!.run, null);
  assert.equal(absorbed.size, 0);
});
