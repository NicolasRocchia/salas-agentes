import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { onEnd, openRooms, refusalOf, tempDir, until } from './helpers.ts';
import { setUp as setUpRoom, type FakeTurn, type Json } from './moderator-setup.ts';
import type { RequestError } from '../src/server/errors.ts';
import { requireNotBlind } from '../src/server/rooms.ts';
import { texts } from '../src/shared/texts/index.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const fail = async () => ({ ok: false, error: 'sin conexión', exitCode: 1 });

async function setUp(t: TestContext) {
  const started = await setUpRoom(t);
  const { app, host, origin, agents, rooms, room, adapter, addAgent, events } = started;
  const ana = addAgent('Ana');
  const beto = addAgent('Beto');
  const { token } = agents.create('Externo');
  const external = agents.idByToken(token)!;
  rooms.join(room.id, external);
  const act = async (method: 'POST' | 'PATCH' | 'PUT', path: string, payload: Json = {}) => {
    const url = `/api/rooms/${room.id}/${path}`;
    const response = await app.inject({ method, url, headers: { host, origin }, payload });
    return { status: response.statusCode, body: response.json() as Json };
  };
  const ask = (body: string, clientId: string = crypto.randomUUID()) => act('POST', 'messages', { body, clientId, blind: true });
  const current = () => rooms.find(room.id);
  const endings = () => events('notice').flatMap(({ body }) => (body!.startsWith('Fin de la ronda') ? [body] : []));
  const hold = () => {
    const held = { release: () => {} };
    adapter.scripts.push(async (turn) => {
      await new Promise<void>((resolve) => (held.release = resolve));
      await turn.say('respuesta demorada');
    });
    return held;
  };
  return { ...started, ana, beto, external, act, ask, current, endings, hold };
}

test('cada convocado responde sin ver a los demás, y después recibe sus respuestas', async (t) => {
  const { adapter, ask, say, ended, replies, endings, current } = await setUp(t);
  let reread: Json = {};
  adapter.scripts.push(
    async (turn) => void (await turn.say('secreto de Ana')),
    async (turn) => {
      reread = await turn.call('read', { since: 0 });
      await turn.say('opinión de Beto');
    },
  );
  assert.equal((await ask('¿SQLite o Postgres?')).status, 201);
  await ended(2);
  await settle();
  assert.deepEqual(replies(), ['secreto de Ana', 'opinión de Beto']);
  const { prompt } = adapter.turns[1]!.request;
  assert.match(prompt, /ronda a ciegas/);
  assert.match(prompt, /¿SQLite o Postgres\?/);
  assert.doesNotMatch(prompt, /secreto de Ana|Mensajes de agentes en esta ronda/);
  assert.doesNotMatch(JSON.stringify(reread), /secreto de Ana/);
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. Respondieron Ana y Beto.']);
  assert.equal(adapter.turns.length, 2);
  assert.equal(current().blind, null);

  say('@Ana y @Beto comparen');
  await ended(4);
  const [ana, beto] = adapter.turns.slice(2).map((turn) => turn.request.prompt);
  assert.match(ana!, /"blind":true.*opinión de Beto/);
  assert.match(beto!, /"blind":true.*secreto de Ana/);
  assert.match(ana!, /Mensajes de agentes en esta ronda: 0 de 6/);
});

test('si hay menciones, solo responden los mencionados', async (t) => {
  const { adapter, addAgent, ask, ended, endings } = await setUp(t);
  addAgent('Carla');
  await ask('@Carla y @Ana opinen');
  await ended(2);
  await settle();
  assert.equal(adapter.turns.length, 2);
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. Respondieron Ana y Carla.']);
});

test('no empieza con trabajo pendiente, con menos de dos agentes ni con un tope que no alcanza', async (t) => {
  const { db, room, adapter, ana, act, ask, say, hold, ended, events, setRule, current, moderator } = await setUp(t);
  const coded = (code: 'blind_round_too_few' | 'blind_round_turns_running' | 'blind_round_run_running') => ({ message: texts().errors[code], code });
  const rejected = async (body: string, problem: Json) => {
    const before = events('message').length;
    assert.deepEqual(await ask(body), { status: 409, body: problem });
    assert.equal(events('message').length, before);
    assert.equal(current().blind, null);
  };
  await rejected('@Ana sola', coded('blind_round_too_few'));
  await rejected('@Ana y @Externo', coded('blind_round_too_few'));
  await act('PATCH', `agents/${ana}`, { muted: true });
  await rejected('opinen', coded('blind_round_too_few'));
  await act('PATCH', `agents/${ana}`, { muted: false });
  setRule('maxAgentMessagesPerRound', 1);
  await rejected('opinen', {
    message: 'El tope por ronda es 1 y convocaste a 2 agentes. Subilo en las reglas de la sala.',
    code: 'blind_round_over_limit',
    values: { limit: 1, count: 2 },
  });
  setRule('maxAgentMessagesPerRound', 2);

  const held = hold();
  say('@Ana hola');
  await until(() => adapter.turns.length === 1);
  await rejected('opinen', coded('blind_round_turns_running'));
  held.release();
  await ended(1);
  await act('POST', 'pause');
  say('@Ana seguí');
  await settle();
  await rejected('opinen', coded('blind_round_turns_running'));
  moderator.stop(room.id);
  await act('POST', 'resume');

  db.prepare(
    `INSERT INTO repo_runs (id, room_id, command, state, requested_by, repo_version, created_at)
     VALUES ('r', ?, 'npm test', 'running', ?, 0, '')`,
  ).run(room.id, ana);
  await rejected('opinen', coded('blind_round_run_running'));
  db.prepare(`UPDATE repo_runs SET state = 'passed'`).run();
  assert.equal((await ask('opinen')).status, 201);
  await ended(3);
});

test('repetir el envío no abre otra ronda, y el mismo id no sirve para un mensaje común', async (t) => {
  const { adapter, act, ask, ended, events } = await setUp(t);
  const [first, second] = await Promise.all([ask('opinen', 'a'), ask('opinen', 'a')]);
  assert.deepEqual([first.status, second.status].sort(), [200, 201]);
  assert.deepEqual(await ask('otra', 'b'), { status: 409, body: { message: texts().errors.blind_round_already, code: 'blind_round_already' } });
  assert.equal((await act('POST', 'messages', { body: 'opinen', clientId: 'a' })).status, 409);
  await ended(2);
  await settle();
  assert.equal(adapter.turns.length, 2);
  assert.equal(events('message').filter(({ author }) => author === 'human').length, 1);
});

test('durante la ronda nadie edita ni pide corridas, y no se cambia el repo', async (t) => {
  const { room, adapter, documents, moderator, rooms, ana, external, act, ask, ended } = await setUp(t);
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  mkdirSync(root);
  writeFileSync(join(root, 'a.txt'), 'hola\n');
  execFileSync('git', ['init', '-q', root]);
  moderator.setRepo(room.id, root);
  moderator.setEditor(room.id, ana);

  const results: Json[] = [];
  let repoStatus = 0;
  let outside: unknown[] = [];
  let direct: unknown;
  adapter.scripts.push(async (turn: FakeTurn) => {
    const reason = 'prueba';
    direct = refusalOf(() => requireNotBlind(moderator.turnByToken(turn.request.token)!));
    const { revision } = await turn.call('repo_read', { path: 'a.txt' });
    assert.ok(revision);
    results.push(
      await turn.call('doc_patch', { section: 'Idea', content: 'mi respuesta', reason }),
      await turn.call('repo_edit', { path: 'a.txt', revision, old_text: 'hola', new_text: 'chau', reason }),
      await turn.call('repo_create', { path: 'b.txt', content: 'x', reason }),
      await turn.call('repo_delete', { path: 'a.txt', revision, reason }),
      await turn.call('repo_run', { command: 'npm test', reason }),
    );
    repoStatus = (await act('PUT', 'repo/editor', { agentId: null })).status;
    const attempts = [
      () => rooms.postMessage({ roomId: room.id, author: external, body: 'Ana dijo tal cosa' }),
      () => documents.patchAsExternal(external, { roomId: room.id, section: 'Idea', content: 'x', reason }),
      () => {
        const refused = rooms.raiseRequestRefused(rooms.find(room.id), external);
        if (refused) throw refused;
      },
    ];
    outside = attempts.map((attempt) => {
      try {
        attempt();
        return 'permitido';
      } catch (error) {
        const { statusCode, code } = error as RequestError;
        return [statusCode, code];
      }
    });
    await turn.say('listo');
  });
  await ask('opinen');
  await ended(2);
  assert.equal(results.length, 5);
  for (const { error } of results) assert.equal(error, texts().errors.blind_no_changes);
  assert.deepEqual(direct, [409, 'blind_no_changes']);
  assert.equal(repoStatus, 409);
  assert.deepEqual(outside, [[409, 'post_blind'], [409, 'save_blind'], [409, 'raise_request_blind']]);
  rooms.postMessage({ roomId: room.id, author: 'human', body: '@Externo ¿y vos?' });
  rooms.postMessage({ roomId: room.id, author: external, body: 'ahora sí' });
});

test('no se inicia una corrida durante la ronda', async (t) => {
  const { db, room, adapter, changes, runs, moderator, ana, ask, hold, ended } = await setUp(t);
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  mkdirSync(root);
  execFileSync('git', ['init', '-q', root]);
  moderator.setRepo(room.id, root);
  moderator.setEditor(room.id, ana);
  const version = db.prepare('SELECT repo_version AS v FROM rooms WHERE id = ?').get(room.id)!.v!;
  db.prepare(
    `INSERT INTO repo_runs (id, room_id, repo, command, state, requested_by, reason, repo_version, created_at)
     VALUES ('r', ?, ?, 'npm test', 'pending', ?, 'probar', ?, '')`,
  ).run(room.id, root, ana, version);
  const held = hold();
  await ask('opinen');
  await until(() => adapter.turns.length === 1);
  assert.throws(() => runs.approve(room.id, 'r', changes.token(room.id)), /terminar la ronda a ciegas/);
  held.release();
  await ended(2);
});

test('una mención dentro de una respuesta a ciegas no da turnos', async (t) => {
  const { adapter, ask, ended, current } = await setUp(t);
  adapter.scripts.push(
    async (turn) => void (await turn.say('@Beto ¿vos qué decís?')),
    async (turn) => void (await turn.say('@Ana ¿y vos?')),
  );
  await ask('opinen');
  await ended(2);
  await settle();
  assert.equal(adapter.turns.length, 2);
  assert.deepEqual(current().queue, []);
});

test('el último que falla se reintenta a ciegas, y recién ahí termina la ronda', async (t) => {
  const { rooms, room, external, adapter, act, ask, ended, events, endings, replies, current, ana, beto } = await setUp(t);
  adapter.scripts.push(async (turn) => void (await turn.say('secreto de Ana')), fail);
  await ask('opinen');
  await ended(2);
  await settle();
  assert.deepEqual(current().blind, { [ana]: 'answered', [beto]: 'failed' });
  assert.deepEqual(endings(), []);
  assert.throws(() => rooms.postMessage({ roomId: room.id, author: external, body: 'hola' }), /ronda a ciegas/);

  const path = `turns/${events('error')[0]!.turn!.id}/retry`;
  assert.deepEqual((await Promise.all([act('POST', path), act('POST', path)])).map(({ status }) => status), [200, 200]);
  await ended(3);
  await settle();
  assert.equal(adapter.turns.length, 3);
  assert.match(adapter.turns[2]!.request.prompt, /ronda a ciegas/);
  assert.match(adapter.turns[2]!.request.prompt, /opinen/);
  assert.doesNotMatch(adapter.turns[2]!.request.prompt, /secreto de Ana/);
  assert.deepEqual(replies(), ['secreto de Ana', 'listo']);
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. Respondieron Ana y Beto.']);
});

test('escribir cierra una ronda incompleta, y el que falló ya no se reintenta', async (t) => {
  const { adapter, act, ask, say, ended, events, endings, current } = await setUp(t);
  adapter.scripts.push(fail);
  await ask('opinen');
  await ended(2);
  await settle();
  say('sigo yo');
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. Respondió Beto. Sin respuesta: Ana.']);
  assert.equal(current().blind, null);
  assert.ok(events('notice')[0]!.seq < events('message').at(-1)!.seq);
  const { status, body } = await act('POST', `turns/${events('error')[0]!.turn!.id}/retry`);
  assert.equal(status, 409);
  assert.deepEqual(body, {
    message: 'La ronda a ciegas ya terminó. Mencioná a Ana para que responda viendo las demás respuestas.',
    code: 'blind_round_over',
    values: { name: 'Ana' },
  });
  await settle();
  assert.equal(adapter.turns.length, 2);
});

test('un mensaje en el medio espera a que la ronda termine, sin perder su lugar en el tope', async (t) => {
  const { adapter, ask, say, hold, ended, setRule, endings, events } = await setUp(t);
  setRule('maxAgentMessagesPerRound', 2);
  const held = hold();
  await ask('opinen');
  await until(() => adapter.turns.length === 1);
  say('@Ana aclaración posterior');
  held.release();
  await ended(3);
  await settle();
  assert.equal(adapter.turns.length, 3);
  assert.doesNotMatch(adapter.turns[1]!.request.prompt, /aclaración posterior|respuesta demorada/);
  assert.match(adapter.turns[2]!.request.prompt, /aclaración posterior/);
  assert.doesNotMatch(adapter.turns[2]!.request.prompt, /Esta es una ronda a ciegas/);
  assert.equal(endings().length, 1);
  assert.equal(events('message').length, 5);
});

test('si escribís en el medio y alguien falla, la ronda se cierra sola', async (t) => {
  const { adapter, ask, say, hold, ended, endings } = await setUp(t);
  const held = hold();
  adapter.scripts.push(fail);
  await ask('opinen');
  await until(() => adapter.turns.length === 1);
  say('gracias');
  held.release();
  await ended(2);
  await settle();
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. Respondió Ana. Sin respuesta: Beto.']);
});

test('la ronda sigue abierta mientras el último piensa', async (t) => {
  const { adapter, ask, hold, ended, endings, current, beto } = await setUp(t);
  adapter.scripts.push(async (turn) => void (await turn.say('primera')));
  const held = hold();
  await ask('opinen');
  await until(() => adapter.turns.length === 2);
  assert.equal(current().blind![beto], 'thinking');
  assert.deepEqual(endings(), []);
  assert.deepEqual(await ask('otra'), { status: 409, body: { message: texts().errors.blind_round_already, code: 'blind_round_already' } });
  held.release();
  await ended(2);
  await settle();
  assert.equal(endings().length, 1);
});

test('la pausa conserva la ronda, y silenciar al último pendiente la termina aun en pausa', async (t) => {
  const { adapter, ask, act, hold, ended, endings, current, beto } = await setUp(t);
  const held = hold();
  await ask('opinen');
  await until(() => adapter.turns.length === 1);
  await act('POST', 'pause');
  held.release();
  await ended(1);
  await settle();
  assert.equal(current().blind![beto], 'pending');
  assert.equal(adapter.turns.length, 1);
  await act('PATCH', `agents/${beto}`, { muted: true });
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. Respondió Ana. Sin respuesta: Beto.']);
  assert.equal(current().blind, null);
});

test('quitar a un convocado que espera lo saca de la ronda, que cierra cuando termina el que piensa', async (t) => {
  const { room, moderator, adapter, ask, hold, ended, endings, current, beto } = await setUp(t);
  const held = hold();
  await ask('opinen');
  await until(() => adapter.turns.length === 1);
  moderator.removeAgent(room.id, beto);
  held.release();
  await ended(1);
  await settle();
  assert.equal(adapter.turns.length, 1);
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. Respondió Ana. Sin respuesta: Beto.']);
  assert.equal(current().blind, null);
});

test('si el que piensa falla al quitarlo, la ronda cierra igual y nombra a los que ya salieron', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { room, moderator, adapter, ask, ended, endings, current, events, ana, beto } = await setUp(t);
  adapter.scripts.push(
    async (turn) => void (await turn.say('secreto de Ana')),
    async (turn) => {
      await turn.aborted();
      throw new Error('el proceso no cerró bien');
    },
  );
  await ask('opinen');
  await until(() => adapter.turns.length === 2);
  moderator.removeAgent(room.id, ana);
  moderator.removeAgent(room.id, beto);
  await ended(2);
  await settle();
  assert.deepEqual(events('error'), []);
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. Respondió Ana. Sin respuesta: Beto.']);
  assert.equal(current().blind, null);
});

test('detener cancela la ronda, y el turno cortado no afecta a la siguiente', async (t) => {
  const { adapter, room, moderator, ask, ended, endings, current } = await setUp(t);
  let finish = () => {};
  adapter.scripts.push(async () => new Promise<void>((resolve) => (finish = resolve)));
  await ask('primera');
  await until(() => adapter.turns.length === 1);
  moderator.stop(room.id);
  assert.equal(current().blind, null);
  assert.equal((await ask('segunda')).status, 409);
  finish();
  await ended(1);
  await settle();
  assert.equal(adapter.turns.length, 1);
  assert.equal((await ask('segunda')).status, 201);
  await ended(3);
  await settle();
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. Respondieron Ana y Beto.']);
});

test('cortar un turno o pasar cuenta como sin respuesta, y la ronda sigue', async (t) => {
  const { adapter, ask, act, ended, endings, current } = await setUp(t);
  adapter.scripts.push(
    (turn) => turn.aborted(),
    async (turn) => void (await turn.call('pass', {})),
  );
  await ask('opinen');
  await until(() => adapter.turns.length === 1);
  await act('POST', `turns/${current().turn!.id}/cut`);
  await ended(2);
  await settle();
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. No respondió nadie.']);
});

test('si la sesión se perdió, el historial reconstruido tampoco muestra las otras respuestas', async (t) => {
  const { adapter, ask, say, ended } = await setUp(t);
  say('@Beto hola');
  await ended(1);
  adapter.scripts.push(
    async (turn) => void (await turn.say('secreto de Ana')),
    async () => ({ ok: false, sessionLost: true, error: 'no está', exitCode: 1 }),
  );
  await ask('opinen');
  await ended(3);
  const { request } = adapter.turns.at(-1)!;
  assert.equal(request.sessionId, null);
  assert.match(request.prompt, /opinen/);
  assert.doesNotMatch(request.prompt, /secreto de Ana/);
});

test('al reabrir la app no queda una ronda a medias ni se reintenta viendo las respuestas', async (t) => {
  const dir = tempDir(t);
  const { db, rooms, agents } = openRooms(dir);
  onEnd(t, () => db.close());
  const { id } = rooms.create('Pruebas');
  for (const name of ['Ana', 'Beto']) rooms.join(id, agents.ensureManaged(name, 'claude-code', 'haiku'));
  rooms.postMessage({ roomId: id, author: 'human', body: 'opinen', clientId: 'a', blind: true });
  const turn = rooms.startTurn(id, rooms.nextBlind(id)!);
  rooms.finishTurn(turn, { error: 'Falló.', markRead: false, details: {} });

  const reopened = openRooms(dir);
  onEnd(t, () => reopened.db.close());
  assert.equal(reopened.rooms.find(id).blind, null);
  assert.throws(() => reopened.rooms.retryTurn(id, turn.id), /ya terminó/);
});

test('reintentar un fallo anterior espera a la ronda incompleta, sin cerrarla', async (t) => {
  const { adapter, addAgent, act, ask, say, ended, events, endings, current, beto } = await setUp(t);
  const carla = addAgent('Carla');
  adapter.scripts.push(fail, async (turn) => void (await turn.say('primera')), fail);
  say('@Carla hola');
  await ended(1);
  await ask('@Ana y @Beto opinen');
  await ended(3);
  await settle();
  const retry = (index: number) => act('POST', `turns/${events('error')[index]!.turn!.id}/retry`);
  assert.equal((await retry(0)).status, 200);
  await settle();
  assert.equal(adapter.turns.length, 3);
  assert.equal(current().blind![beto], 'failed');
  assert.deepEqual(current().queue, [carla]);

  assert.equal((await retry(1)).status, 200);
  await ended(5);
  assert.match(adapter.turns[3]!.request.prompt, /Esta es una ronda a ciegas/);
  assert.doesNotMatch(adapter.turns[4]!.request.prompt, /Esta es una ronda a ciegas/);
  assert.deepEqual(endings(), ['Fin de la ronda a ciegas. Respondieron Ana y Beto.']);
});

test('si no se puede guardar un reintento o un silencio, la ronda queda como estaba', async (t) => {
  const { db, rooms, room, moderator, adapter, ask, ended, events, current, beto } = await setUp(t);
  adapter.scripts.push(async (turn) => void (await turn.say('primera')), fail);
  await ask('opinen');
  await ended(2);
  await settle();
  const { id } = events('error')[0]!.turn!;
  db.exec(`CREATE TRIGGER sin_disco BEFORE INSERT ON events WHEN NEW.type IN ('retry', 'mute')
           BEGIN SELECT RAISE(ABORT, 'sin disco'); END`);
  assert.throws(() => rooms.retryTurn(room.id, id), /sin disco/);
  assert.equal(current().blind![beto], 'failed');
  assert.throws(() => moderator.setMuted(room.id, beto, true), /sin disco/);
  assert.equal(current().blind![beto], 'failed');
  db.exec('DROP TRIGGER sin_disco');
  rooms.retryTurn(room.id, id);
  await ended(3);
});

function openWithBlind(t: TestContext) {
  const dir = tempDir(t);
  let opened = openRooms(dir);
  onEnd(t, () => opened.db.close());
  const { id } = opened.rooms.create('Pruebas');
  const agents = ['Ana', 'Beto'].map((name) => opened.agents.ensureManaged(name, 'claude-code', 'haiku'));
  for (const agent of agents) opened.rooms.join(id, agent);
  return {
    id,
    agents,
    get db() {
      return opened.db;
    },
    get rooms() {
      return opened.rooms;
    },
    say: (body: string, blind = false) => opened.rooms.postMessage({ roomId: id, author: 'human', body, clientId: crypto.randomUUID(), blind }).event,
    answer(answering = agents) {
      for (const agent of answering) {
        const turn = opened.rooms.startTurn(id, agent);
        opened.rooms.answerTurn(turn, { body: 'Que sí.' });
        opened.rooms.finishTurn(turn, { markRead: true, details: {} });
      }
    },
    fail(agent: string) {
      opened.rooms.finishTurn(opened.rooms.startTurn(id, agent), { error: 'sin conexión', markRead: false, details: {} });
    },
    reopen() {
      opened.db.close();
      opened = openRooms(dir);
      opened.rooms.closeLostTurns();
      opened.rooms.closeLostBlindRounds();
    },
    endings: () => opened.rooms.eventsSince(id, 0).flatMap(({ type, body }) => (type === 'notice' && body!.startsWith('Fin de la ronda') ? [body] : [])),
    ended: () =>
      opened.db
        .prepare(`SELECT json_extract(meta, '$.blindEnd') AS question FROM events WHERE room_id = ? AND type = 'notice' ORDER BY seq`)
        .all(id)
        .map(({ question }) => question),
    record(type: 'notice' | 'message', body: string, meta: Json | null) {
      opened.db
        .prepare('INSERT INTO events (room_id, type, author, body, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, type, type === 'notice' ? 'system' : agents[0]!, body, meta && JSON.stringify(meta), new Date().toISOString());
    },
  };
}

test('si la app se cierra en plena ronda a ciegas, al abrirla queda anotado que terminó, una sola vez', (t) => {
  const opened = openWithBlind(t);
  opened.say('¿Qué opinan?', true);
  opened.answer(opened.agents.slice(0, 1));
  opened.say('una cosa más');
  opened.reopen();
  opened.reopen();
  assert.deepEqual(opened.endings(), ['Fin de la ronda a ciegas porque la app se cerró. Respondió Ana.']);
});

test('cada aviso de fin guarda qué pregunta termina, también el que la app anota al abrir', (t) => {
  const opened = openWithBlind(t);
  const first = opened.say('¿Qué opinan?', true).seq;
  opened.answer();
  opened.rooms.settleBlindRound(opened.id);
  const second = opened.say('¿Y de esto?', true).seq;
  opened.reopen();
  assert.deepEqual(opened.ended(), [first, second]);
});

test('con un mensaje en el medio, el aviso de fin sigue diciendo que termina la pregunta, y al abrir la app no se anota otro', (t) => {
  const opened = openWithBlind(t);
  const question = opened.say('¿Qué opinan?', true).seq;
  opened.answer(opened.agents.slice(0, 1));
  opened.say('una cosa más');
  opened.answer(opened.agents.slice(1));
  opened.rooms.settleBlindRound(opened.id);
  opened.reopen();
  opened.reopen();
  assert.deepEqual(opened.ended(), [question]);
});

test('si otra pregunta a ciegas reemplaza a una ronda que falló, cada aviso de fin dice cuál termina', (t) => {
  const opened = openWithBlind(t);
  const first = opened.say('¿Qué opinan?', true).seq;
  opened.answer(opened.agents.slice(0, 1));
  opened.fail(opened.agents[1]!);
  const second = opened.say('¿Y de esto?', true).seq;
  opened.reopen();
  opened.reopen();
  assert.deepEqual(opened.ended(), [first, second]);
});

test('al abrir la app, un aviso de fin vale por la pregunta que dice terminar, y uno anterior a ese dato, por su frase', (t) => {
  const before = 'Fin de la ronda a ciegas. Respondió Ana.';
  const lost = 'Fin de la ronda a ciegas porque la app se cerró.';
  const cases: [type: 'notice' | 'message', body: string, meta: (question: number) => Json | null, kept: string[]][] = [
    ['notice', 'Blind round over. Ana replied.', (question) => ({ blindEnd: question }), []],
    ['notice', before, () => null, [before]],
    ['notice', before, (question) => ({ blindEnd: question - 1 }), [before, `${lost} No respondió nadie.`]],
    ['notice', 'Sala lista.', () => null, [`${lost} No respondió nadie.`]],
    ['message', before, (question) => ({ blind: question }), [`${lost} Respondió Ana.`]],
  ];
  for (const [type, body, meta, kept] of cases) {
    const opened = openWithBlind(t);
    const { seq } = opened.say('¿Qué opinan?', true);
    opened.record(type, body, meta(seq));
    opened.reopen();
    assert.deepEqual(opened.endings(), kept, `${type}: ${body} ${JSON.stringify(meta(seq))}`);
  }
});

test('una ronda a ciegas que terminó, se detuvo o quedó atrás no se vuelve a cerrar al abrir la app', (t) => {
  const opened = openWithBlind(t);
  opened.say('¿Qué opinan?', true);
  opened.answer();
  opened.rooms.settleBlindRound(opened.id);
  opened.say('¿Y de esto?', true);
  opened.rooms.stop(opened.id);
  opened.reopen();
  assert.equal(opened.endings().length, 1);

  opened.say('¿Y de esto otro?', true);
  opened.db.prepare(`INSERT INTO events (room_id, type, author, body, created_at) VALUES (?, 'message', 'human', 'seguimos', ?)`)
    .run(opened.id, new Date().toISOString());
  opened.reopen();
  assert.equal(opened.endings().length, 1);
});
