import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { normalizeAsk, openAsks, type AskChange } from '../src/server/asks.ts';
import { openDatabase, transaction } from '../src/server/db.ts';
import { MAX_RESPONSE_BYTES, sizeOf } from '../src/server/response.ts';
import { Rooms } from '../src/server/rooms.ts';
import { setLanguage, texts } from '../src/shared/texts/index.ts';
import { announce, describeMark, isAskOpen, pendingKeys, rowSummary, summarize, yourTurnOf } from '../src/web/yourTurn.ts';
import { refusalOf } from './helpers.ts';
import { setUp as setUpRoom, type Json } from './moderator-setup.ts';

async function setUp(t: TestContext) {
  const started = await setUpRoom(t);
  const { app, host, origin, agents, rooms, room } = started;
  const join = (name: string) => {
    const { token } = agents.create(name);
    const id = agents.idByToken(token)!;
    rooms.join(room.id, id);
    const call = async (tool: string, args: Json = {}): Promise<Json> => {
      const response = await fetch(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: { room: room.id, ...args } } }),
      });
      const text = await response.text();
      const { content, isError } = JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text).result;
      return isError ? { error: content[0].text } : JSON.parse(content[0].text);
    };
    const send = async (body: string, args: Json = {}) => {
      await call('read');
      const result = await call('send', { body, ...args });
      assert.equal(result.published, true, result.error);
      return result.seq as number;
    };
    return { id, call, send };
  };
  const close = async (seqs: unknown) => {
    const response = await app.inject({ method: 'POST', url: `/api/rooms/${room.id}/asks/done`, headers: { host, origin }, payload: { seqs } });
    return { status: response.statusCode, asks: (response.json() as Json).asks };
  };
  const asks = () => rooms.find(room.id).asks.map(({ text }) => text);
  return { ...started, join, close, asks };
}

const opens = (seq: number, agentId: string): AskChange => ({ seq, opens: { seq, agentId, text: `pedido ${seq}`, at: '' } });
const seqsOf = (changes: AskChange[], upTo?: number) => openAsks(changes, upTo).map(({ seq }) => seq);

test('cada agente tiene un solo pedido abierto y cerrar el viejo no toca el nuevo', () => {
  const history: AskChange[] = [opens(1, 'ana'), opens(2, 'beto'), opens(3, 'ana')];
  assert.deepEqual(seqsOf(history), [2, 3]);
  assert.deepEqual(seqsOf([...history, { seq: 4, closes: [1] }]), [2, 3]);
  assert.deepEqual(seqsOf([...history, { seq: 4, closes: [2, 3] }]), []);
  assert.deepEqual(seqsOf([...history, { seq: 4, leaves: 'ana' }]), [2]);
  assert.deepEqual(seqsOf([...history, { seq: 4, closes: [3] }], 3), [2, 3]);
  assert.deepEqual(seqsOf(history, 2), [1, 2]);
});

test('el pedido queda en una línea, con un largo máximo', () => {
  assert.equal(normalizeAsk('  Elegí\n\n A,\tB\u0007 o C  '), 'Elegí A, B o C');
  assert.equal(normalizeAsk('x'.repeat(140)).length, 140);
  assert.equal([...normalizeAsk('🙂'.repeat(140))].length, 140);
  assert.throws(() => normalizeAsk('x'.repeat(141)), { statusCode: 400, code: 'ask_too_long', values: { length: 141, max: 140 } });
  assert.throws(() => normalizeAsk('x'.repeat(10_000)), { message: /^El pedido tiene 10000 caracteres y el máximo es 140:/ });
  assert.equal(normalizeAsk('Abrir \u202efdp.exe\u202c y \u2066ya\u2069'), 'Abrir fdp.exe y ya');
  for (const empty of ['', ' \n ', '\u200b', '\u0000', '\u202e', '\u034f', '\u3164']) {
    assert.throws(() => normalizeAsk(empty), { statusCode: 400, code: 'ask_empty' }, JSON.stringify(empty));
  }
});

test('un externo pide algo, lo recibe como recordatorio y lo retira sin publicar ni estar convocado', async (t) => {
  const { join, say, rooms, room, events, asks } = await setUp(t);
  const ana = join('Ana');
  const beto = join('Beto');
  say('@Ana y @Beto hola');
  const seq = await ana.send('Tengo tres opciones.', { ask: 'Elegir A, B o C' });
  assert.deepEqual(asks(), ['Elegir A, B o C']);
  assert.deepEqual((await ana.call('read')).open_ask, { seq, ask: 'Elegir A, B o C' });

  const seen = await beto.call('read');
  assert.equal(seen.open_ask, undefined);
  assert.equal(seen.events.at(-1).ask, 'Elegir A, B o C');
  assert.equal((await beto.call('ask_done', { seq })).error, texts().errors.ask_not_yours);
  assert.deepEqual(refusalOf(() => rooms.withdrawAsk(room.id, beto.id, seq)), [404, 'ask_not_yours']);

  rooms.setPaused(room.id, true);
  rooms.setMuted(room.id, ana.id, true);
  const messages = events('message').length;
  assert.equal((await ana.call('ask_done', { seq })).error, undefined);
  assert.equal((await ana.call('ask_done', { seq })).error, undefined);
  assert.deepEqual(asks(), []);
  assert.equal(events('ask_done').length, 1);
  assert.equal(events('message').length, messages);
  assert.equal((await ana.call('read')).open_ask, undefined);
});

test('Listo cierra solo lo que se mostraba, no convoca a nadie y no cuenta como mensaje', async (t) => {
  const { join, say, close, rooms, room, events, adapter, addAgent, asks } = await setUp(t);
  const ana = join('Ana');
  const beto = join('Beto');
  addAgent('Caro');
  say('@Ana y @Beto hola');
  const old = await ana.send('Primero.', { ask: 'Viejo' });
  const other = await beto.send('Otra cosa.', { ask: 'De Beto' });
  const recent = await ana.send('Segundo.', { ask: 'Nuevo' });
  await ana.call('read');
  await beto.call('read');
  rooms.setRules(room.id, { responders: 'all' });
  await ana.call('read');

  const turns = adapter.turns.length;
  const { roundMessages, lastMessageSeq } = rooms.find(room.id);
  assert.equal((await close([old])).status, 200);
  assert.deepEqual(asks(), ['De Beto', 'Nuevo']);
  assert.equal(events('ask_done').length, 0);

  assert.deepEqual((await close([old, other, recent])).asks, []);
  assert.deepEqual(events('ask_done').map(({ author, body, called }) => [author, body, called]), [
    ['human', 'Los pedidos de Beto y Ana están listos.', []],
  ]);
  await close([other, recent]);
  assert.equal(events('ask_done').length, 1);
  assert.equal(adapter.turns.length, turns);
  assert.equal(rooms.unreadFromOthers(room.id, ana.id), 0);
  assert.deepEqual((await ana.call('wait', { timeout: 0.05 })).events, []);
  assert.equal((await ana.call('read')).events.at(-1).type, 'ask_done');
  assert.deepEqual((await ana.call('read')).events, []);
  assert.equal(rooms.find(room.id).roundMessages, roundMessages);
  assert.equal(rooms.find(room.id).lastMessageSeq, lastMessageSeq);

  for (const wrong of [[], ['x'], [0], [1.5], Array(101).fill(1), null]) assert.equal((await close(wrong)).status, 400);
});

test('escribir no cierra el pedido; salir o quitar al agente sí, y no vuelve al reingresar', async (t) => {
  const { join, say, rooms, room, asks } = await setUp(t);
  const ana = join('Ana');
  const beto = join('Beto');
  say('@Ana y @Beto hola');
  await ana.send('Uno.', { ask: 'De Ana' });
  await beto.send('Dos.', { ask: 'De Beto' });
  say('@Ana esperá un rato');
  await ana.send('Dale, espero.');
  assert.deepEqual(asks(), ['De Ana', 'De Beto']);

  rooms.leave(room.id, ana.id, 'human');
  await beto.call('room_leave');
  assert.deepEqual(asks(), []);
  rooms.join(room.id, ana.id);
  assert.deepEqual(asks(), []);
  assert.equal((await ana.call('read')).open_ask, undefined);
});

test('repetir un envío con otro pedido no es el mismo envío', async (t) => {
  const { join, say, asks } = await setUp(t);
  const ana = join('Ana');
  say('@Ana hola');
  await ana.call('read');
  const message = { body: 'Van tres.', client_id: 'x', ask: 'Elegir una' };
  const { seq } = await ana.call('send', message);
  assert.equal((await ana.call('send', { ...message, ask: ' Elegir \n una ' })).seq, seq);
  for (const ask of [undefined, 'Otra cosa']) assert.match((await ana.call('send', { ...message, ask })).error, /otro mensaje/);
  assert.match((await ana.call('send', { body: 'x', ask: 'x'.repeat(141) })).error, /no se publicó nada/);
  assert.deepEqual(asks(), ['Elegir una']);
});

test('un mensaje retenido no abre su pedido y cambiar solo el pedido cuenta como un cambio', async (t) => {
  const { join, say, asks } = await setUp(t);
  const ana = join('Ana');
  const beto = join('Beto');
  say('@Ana y @Beto hola');
  await ana.call('read');
  await beto.send('Yo primero.');
  const message = { body: 'Van tres.', client_id: 'x', ask: 'Elegir una' };
  assert.equal((await ana.call('send', message)).published, false);
  assert.equal((await ana.call('send', message)).published, false);
  assert.deepEqual(asks(), []);
  assert.equal((await ana.call('send', { ...message, ask: 'Elegir dos' })).published, true);
  assert.deepEqual(asks(), ['Elegir dos']);
});

test('un agente de la app pide, lo recuerda en su próximo turno y lo retira antes de pasar', async (t) => {
  const { adapter, addAgent, say, ended, rooms, room, asks } = await setUp(t);
  const caro = addAgent('Caro');
  let repeated: Json[] = [];
  adapter.scripts.push(async (turn) => {
    await turn.call('send', { body: 'Van tres.', ask: 'Elegir una' });
    repeated = [
      await turn.call('send', { body: 'Van tres.', ask: 'Elegir una' }),
      await turn.call('send', { body: 'Van tres.', ask: 'Otra' }),
      await turn.call('send', { body: 'Van tres.' }),
    ];
  });
  say('@Caro hola');
  await ended(1);
  const { seq } = rooms.find(room.id).asks[0]!;
  assert.deepEqual(repeated.map((result) => result.seq ?? 'rechazado'), [seq, 'rechazado', 'rechazado']);
  assert.doesNotMatch(adapter.turns[0]!.request.prompt, /ask_done/);

  adapter.scripts.push(async (turn) => {
    await turn.call('ask_done', { seq });
    await turn.call('pass', {});
  });
  say('@Caro la segunda');
  await ended(2);
  assert.ok(adapter.turns[1]!.request.prompt.includes(JSON.stringify({ seq, ask: 'Elegir una' })));
  assert.match(adapter.turns[1]!.request.prompt, /retiralo con ask_done antes/);
  assert.deepEqual(asks(), []);
  assert.equal(rooms.find(room.id).participants.some(({ id }) => id === caro), true);
  assert.match((await adapter.turns[1]!.call('ask_done', { seq })).status?.toString() ?? '', /401/);
});

test('en una ronda a ciegas, los demás no ven el pedido ni su cierre antes de tiempo', async (t) => {
  const { adapter, addAgent, join, app, host, origin, room, rooms, close, ended, asks } = await setUp(t);
  addAgent('Caro');
  addAgent('Dani');
  const ana = join('Ana');
  let reread: Json = {};
  let outside: Json = {};
  adapter.scripts.push(
    async (turn) => void (await turn.call('send', { body: 'Secreto.', ask: 'Pedido secreto' })),
    async (turn) => {
      assert.deepEqual(asks(), ['Pedido secreto']);
      await close(rooms.find(room.id).asks.map(({ seq }) => seq));
      assert.deepEqual(asks(), []);
      reread = await turn.call('read', { since: 0 });
      outside = await ana.call('read', { since: 0 });
      await turn.say('Opinión propia.');
    },
  );
  const asked = await app.inject({
    method: 'POST',
    url: `/api/rooms/${room.id}/messages`,
    headers: { host, origin },
    payload: { body: '¿Qué opinan?', clientId: 'ciega', blind: true },
  });
  assert.equal(asked.statusCode, 201, asked.body);
  await ended(2);
  for (const seen of [adapter.turns[1]!.request.prompt, JSON.stringify(reread), JSON.stringify(outside)]) {
    assert.match(seen, /Qué opinan/);
    assert.doesNotMatch(seen, /secreto|ask_done/i);
  }
  assert.match(JSON.stringify(await ana.call('read')), /Pedido secreto/);
});

test('el recordatorio entra aunque la lectura esté llena', async (t) => {
  const { join, say, rooms, room } = await setUp(t);
  const ana = join('Ana');
  say('@Ana hola');
  await ana.send('Hola.', { ask: '"'.repeat(140) });
  for (let index = 0; index < 60; index++) {
    rooms.postMessage({ roomId: room.id, author: 'human', body: 'ñ'.repeat(500), clientId: `largo-${index}` });
  }
  const page = await ana.call('read');
  assert.equal(page.has_more, true);
  assert.equal(page.open_ask.ask.length, 140);
  assert.ok(sizeOf(page) <= MAX_RESPONSE_BYTES, `${sizeOf(page)}`);
});

test('una transacción deshecha no deja un pedido, aunque se reutilice su seq', async (t) => {
  const { join: enter, say, rooms, room, db, dir, asks } = await setUp(t);
  const ana = enter('Ana');
  say('@Ana hola');
  await ana.send('Hola.', { ask: 'El bueno' });
  assert.deepEqual(asks(), ['El bueno']);

  const insert = (ask: string) =>
    db
      .prepare(`INSERT INTO events (room_id, type, author, body, meta, created_at) VALUES (?, 'message', ?, 'x', ?, '2026-12-18T12:00:00.000Z')`)
      .run(room.id, ana.id, JSON.stringify({ ask })).lastInsertRowid;
  let lost: number | bigint = 0;
  const undo = new Error('deshacer');
  assert.throws(() =>
    transaction(db, () => {
      lost = insert('El perdido');
      assert.deepEqual(asks(), ['El perdido']);
      throw undo;
    }),
    undo,
  );
  assert.deepEqual(asks(), ['El bueno']);
  const { seq } = say('@Ana otra cosa');
  assert.equal(seq, Number(lost));
  assert.deepEqual(asks(), ['El bueno']);

  const again = openDatabase(join(dir, 'salas.db'));
  try {
    assert.deepEqual(new Rooms(again, dir).find(room.id).asks, rooms.find(room.id).asks);
  } finally {
    again.close();
  }
});

test('la línea sobre el campo resume lo que espera a la persona', () => {
  const participants = [{ id: 'ana', name: 'Ana' }, { id: 'beto', name: 'Beto' }] as never;
  const ask = (seq: number, agentId: string, text: string) => ({ seq, agentId, text, at: '' });
  const room = { participants, asks: [], raises: [], pendingChanges: 0, changesMark: null, editor: 'ana', turn: null, run: null };
  assert.equal(summarize(yourTurnOf(room)), '');
  assert.equal(announce(yourTurnOf(room)), '');
  assert.equal(summarize(yourTurnOf({ ...room, pendingChanges: 1 })), '1 archivo para aplicar');
  const one = { ...room, pendingChanges: 9, asks: [ask(1, 'ana', 'Elegir A o B')] };
  assert.equal(summarize(yourTurnOf(one)), 'Ana te pide: Elegir A o B · 9 archivos para aplicar');
  assert.equal(announce(yourTurnOf(one)), announce(yourTurnOf({ ...one, pendingChanges: 10 })));
  assert.equal(summarize(yourTurnOf({ ...one, turn: { id: 't', agentId: 'ana', startedAt: '' } })), 'Ana te pide: Elegir A o B');
  const asking = { ...one, run: { id: 'corrida', state: 'pending', requesterName: 'Beto' } as never };
  const running = { ...one, run: { state: 'running', requesterName: 'Beto' } as never };
  assert.equal(summarize(yourTurnOf(asking)), 'Beto pide permiso para correr un comando · Ana te pide: Elegir A o B · 9 archivos para aplicar');
  assert.match(announce(yourTurnOf(asking)), /^Te toca a vos: Beto pide permiso para correr un comando\. /);
  assert.equal(summarize(yourTurnOf(running)), summarize(yourTurnOf(one)), 'una corrida en curso no espera a nadie');
  assert.deepEqual([room, one, asking, running].map((each) => pendingKeys(yourTurnOf(each))), [[], ['1', 'files'], ['corrida', '1', 'files'], ['1', 'files']]);
  const two = { ...room, asks: [ask(1, 'ana', 'x'), ask(2, 'beto', 'y')] };
  assert.equal(summarize(yourTurnOf(two)), '2 pedidos: Ana y Beto');
  assert.deepEqual([1, 3, 8].map((seq) => isAskOpen({ asks: two.asks, lastMessageSeq: 7 }, seq)), [true, false, true]);
});

test('la lista de salas dice primero lo que frena a un agente', () => {
  const participants = [{ id: 'ana', name: 'Ana' }] as never;
  const asks = [1, 2].map((seq) => ({ seq, agentId: 'ana', text: 'x', at: '' }));
  const room = { participants, asks: [], raises: [], pendingChanges: 0, changesMark: null, editor: 'ana', turn: null, run: null };
  const run = (state: 'pending' | 'running') => ({ state }) as never;
  assert.equal(rowSummary(room), null);
  assert.equal(rowSummary({ ...room, run: run('running') }), null);
  assert.equal(rowSummary({ ...room, pendingChanges: 1 }), '1\u00a0archivo');
  assert.equal(rowSummary({ ...room, run: run('pending'), asks, pendingChanges: 3 }), '1\u00a0permiso · 2\u00a0pedidos · 3\u00a0archivos');
});

test('los cambios que no están listos esperan a la persona recién a los 15 minutos sin novedades', () => {
  const now = Date.parse('2027-01-01T12:00:00.000Z');
  const mark = (state: 'ready' | 'preparing' | 'changed', minutes: number) =>
    ({ state, by: 'Ana', note: null, at: new Date(now - minutes * 60_000).toISOString() });
  const room = { participants: [] as never, asks: [], raises: [], pendingChanges: 9, changesMark: null, editor: 'ana', turn: null, run: null };
  const seen = (over: object) => {
    const marked = { ...room, ...over };
    const { files, preparing } = yourTurnOf(marked, now);
    return [files, preparing, pendingKeys(yourTurnOf(marked, now)).join(), describeMark(marked, now)];
  };
  assert.deepEqual(seen({}), [9, 0, 'files', null]);
  assert.deepEqual(seen({ changesMark: mark('preparing', 14.9) }), [0, 9, '', 'Ana avisa que todavía no están listos.']);
  assert.deepEqual(seen({ changesMark: mark('preparing', 15) }), [9, 0, 'files', 'Ana avisó que todavía no están listos. Última novedad: hace 15 min.']);
  assert.deepEqual(seen({ changesMark: mark('ready', 60) }), [9, 0, 'files-ready', 'Ana los marcó como listos hace 1 h.']);
  assert.deepEqual(seen({ changesMark: mark('changed', 1) }), [9, 0, 'files', 'Cambiaron después de marcarlos como listos.']);
  assert.deepEqual(seen({ changesMark: mark('preparing', 1), turn: { id: 't', agentId: 'ana', startedAt: '' } }), [0, 0, '', 'Ana avisa que todavía no están listos.']);
  assert.deepEqual(seen({ changesMark: mark('ready', 1), pendingChanges: 0 }), [0, 0, '', null]);

  const ready = { ...room, changesMark: mark('ready', 1) };
  assert.equal(summarize(yourTurnOf(ready, now)), 'Listos para aplicar: 9\u00a0archivos');
  assert.equal(announce(yourTurnOf(ready, now)), 'Te toca a vos: hay archivos listos para aplicar');
  assert.equal(summarize(yourTurnOf({ ...ready, pendingChanges: 1 }, now)), 'Listo para aplicar: 1\u00a0archivo');
  assert.equal(summarize(yourTurnOf({ ...room, changesMark: mark('preparing', 1) }, now)), '');
});

test('en inglés, lo que espera a la persona se dice con las palabras del glosario', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const participants = [{ id: 'ana', name: 'Ana' }, { id: 'beto', name: 'Beto' }, { id: 'caro', name: 'Caro' }] as never;
  const ask = (seq: number, agentId: string, text: string) => ({ seq, agentId, text, at: '' });
  const room = { participants, asks: [], raises: [], pendingChanges: 0, changesMark: null, editor: 'ana', turn: null, run: null };
  const asking = { ...room, pendingChanges: 9, asks: [ask(1, 'ana', 'Pick A or B')], run: { id: 'corrida', state: 'pending', requesterName: 'Beto' } as never };
  assert.equal(summarize(yourTurnOf(asking)), 'Beto asks for permission to run a command · Ana asks you: Pick A or B · 9 files to apply');
  assert.equal(announce(yourTurnOf(asking)), 'Your turn: Beto asks for permission to run a command. Ana asks you: Pick A or B. There are files to apply');
  assert.equal(rowSummary(asking), '1\u00a0approval · 1\u00a0request · 9\u00a0files');
  const several = { ...room, pendingChanges: 1, asks: [ask(1, 'ana', 'x'), ask(2, 'beto', 'y'), ask(3, 'caro', 'z')], raises: [ask(4, 'ana', 'w')] };
  assert.equal(summarize(yourTurnOf(several)), '3 requests: Ana, Beto, and Caro · Ana proposes sending a message to the table · 1 file to apply');
  assert.equal(rowSummary(several), '3\u00a0requests · 1\u00a0proposal · 1\u00a0file');
  const proposals = { ...room, raises: [ask(4, 'ana', 'w'), ask(5, 'beto', 'v')] };
  assert.equal(summarize(yourTurnOf(proposals)), '2 proposals for the table');
  assert.equal(rowSummary(proposals), '2\u00a0proposals');
  assert.equal(announce(yourTurnOf({ ...room, pendingChanges: 2 })), 'Your turn: There are files to apply');
  assert.equal(summarize(yourTurnOf({ ...room, asks: [ask(1, 'nadie', 'z')] })), 'An agent asks you: z');
});
