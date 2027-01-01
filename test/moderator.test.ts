import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Detection } from '../src/server/adapters/adapter.ts';
import { refusal, relayed } from '../src/server/errors.ts';
import { Moderator } from '../src/server/moderator.ts';
import { texts } from '../src/shared/texts/index.ts';
import { connect, onEnd, openRooms, refusalOf, startApp, tempDir, until } from './helpers.ts';
import { FakeAdapter, setUp, type Json } from './moderator-setup.ts';

test('una mención despierta al agente, que responde y retoma su sesión', async (t) => {
  const { rooms, room, adapter, addAgent, say, replies, ended, status } = await setUp(t);
  const claude = addAgent('Claude');
  say('esto no despierta a nadie');
  say('@Claude hola');
  await ended(1);
  say('@Claude ¿y ahora?');
  await ended(2);

  assert.deepEqual(replies(), ['listo', 'listo']);
  const [first, second] = adapter.turns.map((turn) => turn.request);
  assert.equal(first!.sessionId, null);
  assert.match(first!.prompt, /esto no despierta a nadie[\s\S]*@Claude hola/);
  assert.equal(second!.sessionId, 'sesion-1');
  assert.match(second!.prompt, /¿y ahora\?/);
  assert.doesNotMatch(second!.prompt, /hola|listo/);
  assert.notEqual(first!.token, second!.token);
  assert.equal(first!.model, 'haiku');
  assert.equal(status(), 'idle');
  assert.equal(rooms.find(room.id).turn, null);
  assert.ok(rooms.cursor(room.id, claude) > 0);
});

test('la interfaz recibe los eventos en orden y ve quién piensa', async (t) => {
  const { app, host, rooms, room, addAgent, say, ended } = await setUp(t);
  const claude = addAgent('Claude');
  const tab = await connect(t, app, host);
  tab.subscribe(room.id);
  await until(() => tab.events().length > 0);
  say('@Claude hola');
  await ended(1);
  await until(() => tab.events().at(-1)?.type === 'turn_end');
  const seqs = tab.events().map((event) => event.seq);
  assert.deepEqual(seqs, seqs.toSorted((a, b) => a - b));
  assert.deepEqual(seqs, rooms.eventsSince(room.id, 0).map((event) => event.seq));
  const turns = tab.received.flatMap((message) => (message.type === 'room' ? [message.room.turn?.agentId] : []));
  assert.ok(turns.includes(claude));
  assert.equal(turns.at(-1), undefined);
});

test('en un turno se publica una sola vez', async (t) => {
  const { adapter, addAgent, say, replies, ended, rooms, moderator } = await setUp(t);
  addAgent('Claude');
  const results: Json[] = [];
  let direct: unknown;
  adapter.scripts.push(async (turn) => {
    for (const body of ['uno', 'uno', 'dos']) results.push(await turn.say(body));
    direct = refusalOf(() => rooms.answerTurn(moderator.turnByToken(turn.request.token)!, { body: 'dos' }));
  });
  say('@Claude hola');
  await ended(1);
  assert.deepEqual(replies(), ['uno']);
  assert.equal(results[0]!.seq, results[1]!.seq);
  assert.equal(results[2]!.error, texts().errors.turn_answered);
  assert.deepEqual(direct, [409, 'turn_answered']);
});

test('el token de un turno no da acceso a otras tools ni sirve al terminar', async (t) => {
  const { adapter, addAgent, say, replies, ended } = await setUp(t);
  addAgent('Claude');
  const tools: unknown[] = [];
  adapter.scripts.push(async (turn) => {
    for (const tool of ['wait', 'room_join']) {
      tools.push(await turn.call(tool, { room: 'Pruebas' }).then((result) => result.error, () => 'falla'));
    }
  });
  say('@Claude hola');
  await ended(1);
  assert.ok(tools.every(Boolean), JSON.stringify(tools));
  assert.deepEqual(await adapter.turns[0]!.say('tarde'), { status: 401 });
  assert.deepEqual(replies(), []);
});

test('un envío que ya pasó la autenticación no se publica si el turno se cerró', async (t) => {
  const { rooms, room, moderator, adapter, addAgent, say, replies, ended } = await setUp(t);
  addAgent('Claude');
  const original = rooms.answerTurn.bind(rooms);
  t.mock.method(rooms, 'answerTurn', (...args: Parameters<typeof original>) => {
    moderator.stop(room.id);
    return original(...args);
  });
  let result: Json = {};
  adapter.scripts.push(async (turn) => {
    result = await turn.say('tarde');
  });
  say('@Claude hola');
  await ended(1);
  assert.match(result.error, /ya terminó/);
  assert.deepEqual(replies(), []);
});

test('lo que llega durante un turno no se ve ahí y despierta otro', async (t) => {
  const { adapter, addAgent, say, events, ended } = await setUp(t);
  addAgent('Claude');
  let seen: Json = {};
  adapter.scripts.push(async (turn) => {
    say('@Claude segunda');
    say('@Claude tercera');
    seen = await turn.call('read', { since: 0 });
    await turn.say('respuesta');
  });
  say('@Claude primera');
  await ended(2);
  assert.doesNotMatch(JSON.stringify(seen), /segunda/);
  assert.match(adapter.turns[1]!.request.prompt, /segunda[\s\S]*tercera/);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(events('turn_start').length, 2);
});

test('los agentes se dan la palabra de a uno hasta el tope, y un mensaje tuyo los reanuda', async (t) => {
  const { adapter, addAgent, say, events, replies, status, setRule } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  setRule('maxAgentMessagesPerRound', 4);
  let running = 0;
  let most = 0;
  for (let index = 0; index < 8; index++) {
    adapter.scripts.push(async (turn) => {
      most = Math.max(most, ++running);
      await turn.say(index % 2 ? '@Ana seguí' : '@Beto seguí');
      running--;
    });
  }
  say('@Ana empezá');
  await until(() => status() === 'limit');
  assert.equal(replies().length, 4);
  assert.equal(most, 1);
  assert.match(events('pause')[0]!.body!, /tope de la ronda: 4/);

  say('@Ana seguí vos');
  await until(() => replies().length === 8 && status() === 'limit');
});

test('detener corta el turno, vacía la cola y frena la sala hasta que escribas', async (t) => {
  const { app, host, origin, room, adapter, addAgent, say, events, ended, status } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  adapter.scripts.push((turn) => turn.aborted().then(() => ({ ok: false, exitCode: null })));
  say('@Ana y @Beto, hola');
  await until(() => adapter.turns.length === 1);
  const response = await app.inject({
    method: 'POST',
    url: `/api/rooms/${room.id}/stop`,
    headers: { host, origin },
    payload: {},
  });
  assert.equal(response.statusCode, 200);
  await ended(1);
  assert.deepEqual(events('stop').map((event) => event.body), ['Sala detenida.']);
  assert.equal(status(), 'stopped');
  assert.equal(adapter.turns.length, 1);

  say('@Beto ahora vos');
  await ended(2);
  assert.equal(status(), 'idle');
});

test('un agente activo no se corta aunque tarde; uno mudo sí, y después vuelve a recibir lo pendiente', async (t) => {
  const { adapter, addAgent, say, events, replies, ended } = await setUp(t);
  addAgent('Claude');
  adapter.inactivityTimeoutMs = 120;
  adapter.beat = 20;
  adapter.scripts.push(async (turn) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await turn.say('tardé pero llegué');
  });
  say('@Claude trabajo largo');
  await ended(1);
  assert.deepEqual(replies(), ['tardé pero llegué']);

  adapter.beat = null;
  adapter.scripts.push((turn) => turn.aborted().then(() => ({ ok: false, exitCode: null })));
  say('@Claude pregunta perdida');
  await ended(2);
  assert.match(events('error')[0]!.body!, /sin dar señales de vida/);
  say('@Claude ¿y?');
  await ended(3);
  assert.match(adapter.turns[2]!.request.prompt, /pregunta perdida/);
});

test('si la app se congela un rato, como al suspender la PC, no corta a quien seguía trabajando', async (t) => {
  const { adapter, addAgent, say, replies, events, ended } = await setUp(t);
  addAgent('Claude');
  adapter.inactivityTimeoutMs = 200;
  adapter.beat = 20;
  adapter.scripts.push(async (turn) => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await turn.say('sigo acá');
  });
  say('@Claude trabajo largo');
  await ended(1);
  assert.deepEqual(events('error'), []);
  assert.deepEqual(replies(), ['sigo acá']);
});

test('si responde y después falla, no repite el pedido ni muestra un error', async (t) => {
  const { adapter, addAgent, say, events, ended } = await setUp(t);
  addAgent('Claude');
  adapter.scripts.push(async (turn) => {
    await turn.say('listo');
    return { ok: false, error: 'se cayó', exitCode: 1 };
  });
  say('@Claude primera');
  await ended(1);
  assert.deepEqual(events('error'), []);
  say('@Claude segunda');
  await ended(2);
  assert.doesNotMatch(adapter.turns[1]!.request.prompt, /primera/);
});

test('un fallo o un turno sin respuesta se avisan en la sala', async (t) => {
  const { adapter, addAgent, say, events, ended } = await setUp(t);
  addAgent('Claude');
  adapter.scripts.push(async () => ({ ok: false, error: 'Falta iniciar sesión.', exitCode: 1 }), async () => {});
  say('@Claude hola');
  await ended(1);
  assert.equal(events('error')[0]!.body, 'Claude no pudo responder. Falta iniciar sesión.');
  say('@Claude hola');
  await ended(2);
  assert.equal(events('turn_end')[1]!.body, 'Claude terminó su turno sin responder.');
});

test('lo que un agente contesta sin usar send se publica igual, marcado, y sus menciones dan la palabra', async (t) => {
  const { adapter, addAgent, say, events, replies, ended } = await setUp(t);
  addAgent('Claude');
  const beto = addAgent('Beto');
  adapter.scripts.push(async () => ({ finalText: '@Beto, encontré esto:\n\n- un problema' }));
  say('@Claude revisá');
  await ended(2);
  assert.deepEqual(replies(), ['@Beto, encontré esto:\n\n- un problema', 'listo']);
  const [rescued, sent] = events('message').filter(({ author }) => author !== 'human');
  assert.deepEqual([rescued!.unsent, sent!.unsent], [true, false]);
  assert.deepEqual(rescued!.mentions, [beto]);
  assert.match(adapter.turns[1]!.request.prompt, /encontré esto/);
  assert.deepEqual(events('turn_end').map(({ body }) => body), [null, null]);
  say('@Claude ¿algo más?');
  await ended(3);
  assert.doesNotMatch(adapter.turns[2]!.request.prompt, /revisá/, 'lo que ya contestó no vuelve a llegarle');
});

test('el cierre de un turno que ya respondió, pasó o no terminó bien no se publica', async (t) => {
  const { moderator, room, adapter, addAgent, say, events, replies, ended } = await setUp(t);
  addAgent('Claude');
  const finalText = 'Ya publiqué mi respuesta en la sala.';
  adapter.scripts.push(
    async (turn) => {
      await turn.say('uno');
      return { finalText };
    },
    async (turn) => {
      await turn.call('pass', {});
      return { finalText };
    },
    async () => ({ ok: false, error: 'se cayó', exitCode: 1, finalText }),
    async () => ({ finalText: ' \n' }),
    async (turn) => {
      await turn.aborted();
      return { finalText };
    },
  );
  for (const count of [1, 2, 3, 4]) {
    say('@Claude hola');
    await ended(count);
  }
  say('@Claude hola');
  await until(() => adapter.turns.length === 5);
  moderator.stop(room.id);
  await ended(5);
  assert.deepEqual(replies(), ['uno']);
  assert.equal(events('turn_end')[3]!.body, 'Claude terminó su turno sin responder.');
});

test('lo rescatado también vale si editó el documento, en pausa y a ciegas', async (t) => {
  const { rooms, room, adapter, addAgent, say, events, ended } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  const rescued = () => events('message').filter(({ unsent }) => unsent);
  adapter.scripts.push(async (turn) => {
    await turn.call('doc_patch', { section: 'Plan', content: 'uno', reason: 'prueba' });
    rooms.setPaused(room.id, true);
    return { finalText: 'Ya está el plan.' };
  });
  say('@Ana hola');
  await ended(1);
  assert.equal(rescued()[0]!.body, 'Ya está el plan.');

  rooms.setPaused(room.id, false);
  adapter.scripts.push(async () => ({ finalText: '@Beto, la mía' }));
  rooms.postMessage({ roomId: room.id, author: 'human', body: '¿Qué opinan?', clientId: 'ciega', blind: true });
  await ended(3);
  assert.deepEqual([rescued()[1]!.body, rescued()[1]!.blind], ['@Beto, la mía', true]);
  assert.doesNotMatch(adapter.turns[2]!.request.prompt, /la mía/);
  await until(() => events('notice').some(({ body }) => body === 'Fin de la ronda a ciegas. Respondieron Ana y Beto.'));
});

test('un texto larguísimo se corta con aviso, sin partir una mención ni perder a quién le daba la palabra', async (t) => {
  const { adapter, addAgent, say, events, ended } = await setUp(t);
  const ana = addAgent('Ana');
  addAgent('Beto');
  const called = addAgent('BetoLargo');
  const note = '\n\n(La app cortó este mensaje: era más largo de lo que entra en uno.)';
  const filler = 'x'.repeat(100_000 - note.length - ' @Beto'.length);
  adapter.scripts.push(async () => ({ finalText: `${filler} @BetoLargo, seguí vos. ${filler}` }));
  say('@Ana hola');
  await ended(2);
  const rescued = events('message').find(({ unsent }) => unsent)!;
  assert.equal(rescued.body, `${filler} ${note}`);
  assert.deepEqual(rescued.mentions, [called]);
  assert.deepEqual(events('turn_end').map(({ turn }) => turn!.agentId), [ana, called]);
});

test('si la sesión se perdió, empieza otra con el historial y sus propios mensajes', async (t) => {
  const { adapter, addAgent, say, replies, ended } = await setUp(t);
  addAgent('Claude');
  adapter.scripts.push((turn) => turn.say('mi propuesta: Foro').then(() => {}));
  say('@Claude proponé un nombre');
  await ended(1);
  adapter.scripts.push(async () => ({ ok: false, sessionLost: true, exitCode: 1 }));
  say('@Claude ¿cuál era?');
  await ended(2);
  const retry = adapter.turns[2]!.request;
  assert.equal(retry.sessionId, null);
  assert.match(retry.prompt, /proponé un nombre[\s\S]*mi propuesta: Foro[\s\S]*¿cuál era\?/);
  assert.deepEqual(replies(), ['mi propuesta: Foro', 'listo']);
});

test('con mucho pendiente recibe lo último y sabe desde dónde leer el resto', async (t) => {
  const { adapter, addAgent, say, ended } = await setUp(t);
  addAgent('Claude');
  say(`viejo ${'a'.repeat(30_000)}`);
  say(`nuevo ${'b'.repeat(30_000)}`);
  let page: Json = {};
  adapter.scripts.push(async (turn) => {
    page = await turn.call('read', { since: 0 });
    await turn.say('listo');
  });
  say('@Claude resumí');
  await ended(1);
  const { prompt } = adapter.turns[0]!.request;
  assert.match(prompt, /since: 0/);
  assert.match(prompt, /nuevo[\s\S]*resumí/);
  assert.doesNotMatch(prompt, /viejo/);
  assert.match(JSON.stringify(page.events), /viejo/);
  assert.equal(page.has_more, true);
});

test('cada agente corre con su propio adaptador y se pasan la palabra', async (t) => {
  const { room, adapter, codex, addAgent, say, replies, ended } = await setUp(t);
  addAgent('Claude');
  addAgent('GPT', room.id, 'codex');
  adapter.scripts.push((turn) => turn.say('@GPT ¿qué opinás?').then(() => {}));
  codex.scripts.push((turn) => turn.say('de acuerdo').then(() => {}));
  say('@Claude empezá');
  await ended(2);
  assert.deepEqual(replies(), ['@GPT ¿qué opinás?', 'de acuerdo']);
  assert.deepEqual([adapter.turns.length, codex.turns.length], [1, 1]);
  assert.match(codex.turns[0]!.request.prompt, /"name":"Claude","kind":"agent"/);
});

test('dos salas tienen turnos a la vez', async (t) => {
  const { rooms, adapter, addAgent, say } = await setUp(t);
  addAgent('Claude');
  const other = rooms.create('Otra');
  addAgent('Claude', other.id);
  const both = () => until(() => adapter.turns.length === 2);
  adapter.scripts.push(both, both);
  say('@Claude hola');
  say('@Claude hola', other.id);
  await both();
});

test('los eventos de turno no despiertan a un agente externo', async (t) => {
  const { rooms, room, agents, adapter, addAgent, say, ended } = await setUp(t);
  addAgent('Claude');
  const external = agents.idByToken(agents.create('GPT').token)!;
  rooms.join(room.id, external);
  say('@Claude hola');
  adapter.scripts.push(async () => {
    rooms.readUnread(room.id, external);
  });
  await ended(1);
  assert.equal(rooms.unreadFromOthers(room.id, external), 0);
});

test('al cerrar, corta el turno, lo registra y no inicia otro', async (t) => {
  const { app, adapter, addAgent, say, events, status } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  adapter.scripts.push((turn) => turn.aborted().then(() => ({ ok: false, exitCode: null })));
  say('@Ana y @Beto, hola');
  await until(() => adapter.turns.length === 1);
  await app.close();
  assert.match(events('turn_end')[0]!.body!, /Ana se interrumpió/);
  assert.equal(adapter.turns.length, 1);
  assert.equal(status(), 'idle');
});

test('un turno que quedó abierto por una caída se cierra al arrancar', (t) => {
  const dir = tempDir(t);
  const first = openRooms(dir);
  const room = first.rooms.create('Pruebas');
  const claude = first.agents.ensureManaged('Claude', 'claude-code', 'haiku');
  first.rooms.join(room.id, claude);
  first.rooms.startTurn(room.id, claude);
  first.db.close();

  const { db, rooms } = openRooms(dir);
  onEnd(t, () => db.close());
  assert.equal(rooms.find(room.id).status, 'running');
  rooms.closeLostTurns();
  rooms.closeLostTurns();
  const ends = rooms.eventsSince(room.id, 0).filter((event) => event.type === 'turn_end');
  assert.deepEqual(ends.map((event) => event.body), [
    'El turno de Claude se interrumpió porque la app se cerró.',
  ]);
  assert.equal(rooms.find(room.id).status, 'idle');
});

test('la API suma un agente, lo reutiliza y rechaza datos no válidos', async (t) => {
  const { app, host, origin, room, rooms, agents } = await setUp(t);
  agents.create('Externo');
  const add = (payload: Json) =>
    app.inject({ method: 'POST', url: `/api/rooms/${room.id}/agents`, headers: { host, origin }, payload });
  assert.equal((await add({ name: 'Claude', adapter: 'claude-code', model: 'sonnet' })).statusCode, 200);
  const again = (await add({ name: 'claude', adapter: 'claude-code', model: 'opus' })).json();
  assert.deepEqual(
    again.participants.map(({ name, model }: Json) => [name, model]),
    [['Nico', null], ['Claude', 'opus']],
  );
  const statuses = [];
  for (const payload of [
    { name: 'GPT', adapter: 'codex', model: 'gpt-6-astra' },
    { name: 'Claude', adapter: 'codex', model: 'gpt-6-astra' },
    { name: 'Externo', adapter: 'claude-code', model: 'opus' },
    { name: 'Con espacio', adapter: 'claude-code', model: 'opus' },
    { name: 'Otro', adapter: 'codex', model: null },
    { name: 'Otro', adapter: 'codex', model: 'gpt-7' },
    { name: 'Otro', adapter: 'codex', model: '--resume' },
    { name: 'Otro', adapter: 'codex', model: 'con espacio' },
    { name: 'Otro', adapter: 'codex', model: '' },
    { name: 'Otro', adapter: 'external', model: 'opus' },
  ]) {
    statuses.push((await add(payload)).statusCode);
  }
  assert.deepEqual(statuses, [200, 409, 409, 400, 200, 200, 400, 400, 400, 400]);
  const refused = async (payload: Json) => {
    const response = await add(payload);
    return [response.statusCode, response.json()];
  };
  assert.deepEqual(await refused({ name: ' CLAUDE ', adapter: 'codex', model: null }), [
    409,
    { message: '"Claude" ya existe y es de otro tipo. Elegí otro nombre.', code: 'agent_name_other_kind', values: { name: 'Claude' } },
  ]);
  assert.deepEqual(await refused({ name: 'Con espacio', adapter: 'codex', model: null }), [
    400,
    { message: 'El nombre lleva hasta 32 letras, números o guiones, sin espacios.', code: 'name_invalid', values: { count: 32 } },
  ]);
  const invalid = {
    message: 'Ese nombre de modelo no vale: lleva hasta 80 letras de la a a la z, números o los signos . _ : / [ ] -, y empieza con una letra o un número.',
    code: 'model_invalid',
    values: { count: 80 },
  };
  for (const model of ['--resume', '-m', 'con espacio', '', ' opus', 'opus ', 'opus\n', 'opus\n--resume', 'a\tb', 'ópus', 'a;b', 'a"b', 'a$(b)', '.oculto', '[1m]', 'x'.repeat(81)]) {
    assert.deepEqual(await refused({ name: 'Otro', adapter: 'codex', model }), [400, invalid], JSON.stringify(model));
    assert.deepEqual(await refused({ name: 'Nuevo', adapter: 'codex', model }), [400, invalid], JSON.stringify(model));
    assert.deepEqual(await refused({ name: 'Con espacio', adapter: 'codex', model }), [400, invalid], 'antes que el nombre, se mira el modelo');
  }
  assert.deepEqual(
    rooms.find(room.id).participants.map(({ name, model }) => [name, model]),
    [['Nico', null], ['Claude', 'opus'], ['GPT', 'gpt-6-astra'], ['Otro', 'gpt-7']],
    'un rechazo no suma a nadie ni cambia el modelo guardado',
  );
  assert.equal(agents.idByName('Nuevo'), undefined);
  assert.deepEqual(await app.inject({ method: 'POST', url: '/api/rooms/no-existe/agents', headers: { host, origin }, payload: { name: 'Otro', adapter: 'codex', model: '--x' } }).then((answer) => [answer.statusCode, answer.json()]), [
    400,
    invalid,
  ]);
  assert.equal((await refused({ name: 'Otro', adapter: 'external', model: '--x' }))[1].code, undefined, 'antes que el modelo, se mira el resto del pedido');
  for (const model of ['a', '9', 'gpt-5.6-luna', 'us.anthropic.claude:0', 'opus[1m]', 'x'.repeat(80), 'a/b_c']) {
    assert.equal((await add({ name: 'Otro', adapter: 'codex', model })).statusCode, 200, model);
  }
  assert.equal(rooms.find(room.id).participants.find(({ name }) => name === 'Otro')!.model, 'a/b_c');
  assert.equal((await add({ name: 'Otro', adapter: 'codex', model: 7 })).statusCode, 200);
  assert.equal(rooms.find(room.id).participants.find(({ name }) => name === 'Otro')!.model, '7', 'lo que llega como número se guarda como el texto que pasó el chequeo');
  assert.deepEqual(await refused({ name: 'Otro', adapter: 'codex', model: -5 }), [400, invalid]);
  for (const model of [['opus'], ['--resume'], { a: 1 }]) {
    const [status, answer] = await refused({ name: 'Otro', adapter: 'codex', model });
    assert.deepEqual([status, answer.code], [400, undefined], JSON.stringify(model));
  }
});

test('la base de una versión anterior conserva sus salas', (t) => {
  const dir = tempDir(t);
  const { db, rooms } = openRooms(dir);
  const room = rooms.create('Vieja');
  db.exec(`ALTER TABLE rooms DROP COLUMN changes_mark;
    ALTER TABLE rooms DROP COLUMN archived;
    DROP TABLE settings;
    ALTER TABLE metasala_links DROP COLUMN remote_voice;
    ALTER TABLE rooms DROP COLUMN spokesperson;
    DROP TABLE metasala_links;
    ALTER TABLE agents DROP COLUMN guest_convenes;
    ALTER TABLE rooms DROP COLUMN meta;
    ALTER TABLE agents DROP COLUMN guest_room;
    ALTER TABLE agents DROP COLUMN model;
    DROP TABLE repo_commits;
    ALTER TABLE rooms DROP COLUMN commit_message;
    ALTER TABLE rooms DROP COLUMN commit_by;
    ALTER TABLE rooms DROP COLUMN commit_version;
    DROP TABLE attachments;
    DROP TABLE doc_versions;
    DROP TABLE doc_files;
    ALTER TABLE rooms DROP COLUMN paused;
    DROP TABLE repo_changes;
    DROP TABLE repo_publications;
    ALTER TABLE rooms DROP COLUMN repo;
    DROP TABLE repo_runs;
    ALTER TABLE rooms DROP COLUMN editor;
    ALTER TABLE rooms DROP COLUMN repo_version;
    ALTER TABLE room_agents DROP COLUMN muted;
    ALTER TABLE room_agents DROP COLUMN role;
    ALTER TABLE room_agents DROP COLUMN present;
    ALTER TABLE room_agents DROP COLUMN reads_repo;
    UPDATE rooms SET status = 'paused', rules = json_set(rules, '$.turnTimeoutMs', 300000);
    PRAGMA user_version = 1;`);
  db.close();
  const reopened = openRooms(dir);
  onEnd(t, () => reopened.db.close());
  assert.deepEqual(reopened.rooms.list(), [{ ...room, status: 'limit' }]);
  assert.equal(join(dir, 'salas', room.id), reopened.rooms.workdir(room.id));
});

test('un agente puede pasar: no publica nada, no gasta la ronda y no vuelve a recibir lo mismo', async (t) => {
  const { rooms, room, adapter, addAgent, say, events, replies, ended, documents, moderator } = await setUp(t);
  addAgent('Claude');
  const results: Json[] = [];
  let direct: unknown;
  const states: unknown[] = [];
  adapter.scripts.push(async (turn) => {
    results.push(await turn.call('pass', {}), await turn.call('pass', {}), await turn.say('me arrepentí'));
    states.push(refusalOf(() => rooms.answerTurn(moderator.turnByToken(turn.request.token)!, { body: 'me arrepentí' })));
    results.push(await turn.call('doc_patch', { section: 'A', content: 'a', reason: 'r' }));
    direct = refusalOf(() => documents.patchInTurn(moderator.turnByToken(turn.request.token)!, { section: 'A', content: 'a', reason: 'r' }));
    return { ok: false, error: 'se cayó', exitCode: 1 };
  });
  say('@Claude primera');
  await ended(1);
  assert.match(results[1]!.next, /Pasaste/);
  assert.equal(results[2]!.error, texts().errors.turn_passed);
  assert.equal(results[3]!.error, texts().errors.doc_turn_passed);
  assert.deepEqual(direct, [409, 'doc_turn_passed']);
  assert.deepEqual(replies(), []);
  assert.deepEqual(events('error'), []);
  assert.equal(events('turn_end')[0]!.body, 'Claude pasó: no tiene nada que agregar.');
  assert.equal(rooms.find(room.id).roundMessages, 0);
  assert.equal(rooms.find(room.id).documentVersion, 0);

  adapter.scripts.push(async (turn) => {
    await turn.say('ahora sí');
    results.push(await turn.call('pass', {}));
    states.push(refusalOf(() => rooms.passTurn(moderator.turnByToken(turn.request.token)!)));
  });
  say('@Claude segunda');
  await ended(2);
  assert.doesNotMatch(adapter.turns[1]!.request.prompt, /primera/);
  assert.equal(results[4]!.error, texts().errors.turn_answered);
  assert.deepEqual(states, [[409, 'turn_passed'], [409, 'turn_answered']]);
});

test('pasar sin haber sido mencionado no deja aviso en la sala', async (t) => {
  const { rooms, room, adapter, addAgent, say, events, ended } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto');
  rooms.setRules(room.id, { responders: 'all' });
  adapter.scripts.push(async (turn) => void (await turn.say('listo')));
  adapter.scripts.push(async (turn) => void (await turn.call('pass', {})));
  say('hola');
  await ended(2);
  assert.deepEqual(events('turn_end').slice(0, 2).map((event) => event.body), [null, null]);
});

test('si la persona escribe mientras piensa, el mencionado que pasa igual deja el aviso', async (t) => {
  const { adapter, addAgent, say, events, ended } = await setUp(t);
  addAgent('Beto');
  adapter.scripts.push(async (turn) => {
    say('otra cosa');
    await turn.call('pass', {});
  });
  say('@Beto hola');
  await ended(1);
  assert.equal(events('turn_end')[0]!.body, 'Beto pasó: no tiene nada que agregar.');
});

test('quitar a un agente de la app corta su turno, sigue la cola y al volver empieza de cero', async (t) => {
  const { app, host, origin, rooms, room, adapter, addAgent, say, ended, events, replies } = await setUp(t);
  const ana = addAgent('Ana');
  addAgent('Beto');
  let late: Json = {};
  adapter.scripts.push(async (turn) => {
    await turn.aborted();
    late = await turn.say('tarde');
    return { ok: false, exitCode: null };
  });
  say('@Ana y @Beto hola');
  await until(() => adapter.turns.length === 1);
  rooms.saveSession(room.id, ana, 'vieja');
  const url = `/api/rooms/${room.id}/agents/${ana}`;
  assert.equal((await app.inject({ method: 'DELETE', url, headers: { host, origin } })).statusCode, 200);
  await ended(2);
  assert.ok(late.error ?? late.status);
  assert.ok(!replies().includes('tarde'));
  assert.deepEqual(rooms.find(room.id).participants.map(({ name }) => name), ['Nico', 'Beto']);
  assert.deepEqual([events('turn_end')[0]!.body, events('error').length], [null, 0]);
  assert.equal(rooms.session(room.id, ana), null);
  assert.ok(!rooms.find(room.id).queue.includes(ana));

  addAgent('Ana');
  say('@Ana volviste');
  await ended(3);
  assert.equal(adapter.turns.at(-1)!.request.sessionId, null);
});

test('si vuelve mientras el proceso anterior sigue vivo, ese proceso no publica ni le deja su sesión', async (t) => {
  const { rooms, room, moderator, adapter, addAgent, say, ended, replies } = await setUp(t);
  const ana = addAgent('Ana');
  let release = () => {};
  let late: Json = {};
  adapter.scripts.push(async (turn) => {
    await turn.aborted();
    await new Promise<void>((resolve) => (release = resolve));
    late = await turn.say('tarde');
  });
  say('@Ana hola');
  await until(() => adapter.turns.length === 1);
  moderator.removeAgent(room.id, ana);
  addAgent('Ana');
  say('@Ana volviste');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(adapter.turns.length, 1);
  release();
  await ended(2);
  assert.ok(late.error ?? late.status);
  assert.deepEqual(replies(), ['listo']);
  assert.equal(adapter.turns[1]!.request.sessionId, null);
  assert.equal(rooms.find(room.id).participants.filter(({ name }) => name === 'Ana').length, 1);
});

test('quitar a otro agente no corta el turno del que está pensando', async (t) => {
  const { rooms, room, moderator, adapter, addAgent, say, ended, replies } = await setUp(t);
  const failures = t.mock.method(console, 'error', () => {});
  addAgent('Ana');
  const beto = addAgent('Beto');
  let finish = () => {};
  adapter.scripts.push(async (turn) => {
    await new Promise<void>((resolve) => (finish = resolve));
    await turn.say('sigo');
  });
  say('@Ana y @Beto hola');
  await until(() => adapter.turns.length === 1);
  assert.deepEqual(rooms.find(room.id).queue, [beto]);
  moderator.removeAgent(room.id, beto);
  assert.deepEqual(rooms.find(room.id).queue, []);
  finish();
  await ended(1);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(replies(), ['sigo']);
  assert.equal(adapter.turns.length, 1);
  assert.equal(failures.mock.callCount(), 0);
});

test('cada turno informa la ronda y que se puede pasar, también en una sesión ya empezada', async (t) => {
  const { adapter, addAgent, say, ended } = await setUp(t);
  addAgent('Ana');
  adapter.scripts.push(async (turn) => void (await turn.say('listo')));
  say('@Ana hola');
  await ended(1);
  say('@Ana y ahora');
  await ended(2);
  const { sessionId, prompt } = adapter.turns[1]!.request;
  assert.equal(sessionId, 'sesion-1');
  assert.match(prompt, /en esta ronda: 0 de 6/);
  assert.match(prompt, /llamá a pass/);
});

test('la interfaz ve quién sigue, sin repetir al que está pensando', async (t) => {
  const { app, host, rooms, room, adapter, addAgent, say, ended } = await setUp(t);
  const [ana, beto, caro] = ['Ana', 'Beto', 'Caro'].map((name) => addAgent(name));
  const tab = await connect(t, app, host);
  tab.subscribe(room.id);
  await until(() => tab.events().length > 0);
  adapter.scripts.push(async (turn) => void (await turn.say('@Caro después vos')));
  say('@Ana y @Beto hola');
  await ended(3);
  await until(() => tab.events().at(-1)?.type === 'turn_end');
  const states = tab.received.flatMap((message) =>
    message.type === 'room' && message.room.turn ? [[message.room.turn.agentId, message.room.queue]] : [],
  );
  assert.deepEqual(states[0], [ana, [beto]]);
  assert.ok(states.some(([agent, queue]) => agent === ana && String(queue) === String([beto, caro])));
  assert.deepEqual(states.at(-1), [caro, []]);
  assert.deepEqual(rooms.find(room.id).queue, []);
});

test('detener una cadena y reabrir la app no trae respuestas nuevas', async (t) => {
  const { rooms, room, moderator, documents, changes, runs, adapter, codex, addAgent, say, replies, ended } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto', undefined, 'codex');
  adapter.scripts.push((turn) => turn.aborted().then(() => ({ ok: false, exitCode: null })));
  say('@Ana y @Beto hola');
  await until(() => adapter.turns.length === 1);
  moderator.stop(room.id);
  await ended(1);
  await moderator.close();

  const reopened = new Moderator({ rooms, documents, changes, runs, adapters: [adapter, codex], mcpUrl: 'http://127.0.0.1:1/mcp' });
  reopened.start();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(rooms.find(room.id).queue, []);
  assert.equal(rooms.find(room.id).status, 'stopped');
  assert.equal(adapter.turns.length + codex.turns.length, 1);
  assert.deepEqual(replies(), []);
  await reopened.close();
});

test('reintentar repite solo el turno fallido, una vez, con lo que había quedado pendiente', async (t) => {
  const { app, host, origin, room, adapter, codex, addAgent, say, events, replies, ended } = await setUp(t);
  addAgent('Ana');
  addAgent('Beto', undefined, 'codex');
  const retry = async (turnId: string) => {
    const url = `/api/rooms/${room.id}/turns/${turnId}/retry`;
    return (await app.inject({ method: 'POST', url, headers: { host, origin }, payload: {} })).statusCode;
  };
  adapter.scripts.push(async () => ({ ok: false, error: 'sin conexión', exitCode: 1 }));
  say('@Ana y @Beto consulta');
  await ended(2);
  assert.deepEqual(replies(), ['listo']);

  const { turn } = events('error')[0]!;
  assert.deepEqual(await Promise.all([retry(turn!.id), retry(turn!.id)]), [200, 200]);
  await ended(3);
  assert.equal(await retry(turn!.id), 200);
  assert.deepEqual(events('retry').map((event) => event.body), ['Reintento del turno de Ana.']);
  assert.equal(adapter.turns.length, 2);
  assert.equal(codex.turns.length, 1);
  assert.match(adapter.turns[1]!.request.prompt, /consulta/);
  assert.equal(await retry(events('turn_start')[1]!.turn!.id), 404);
});

test('no se reintenta con la sala detenida ni a un agente en silencio, y en pausa espera', async (t) => {
  const { app, host, origin, rooms, room, moderator, adapter, addAgent, say, events, ended } = await setUp(t);
  const ana = addAgent('Ana');
  const refused = async (turnId: string) => {
    const response = await app.inject({ method: 'POST', url: `/api/rooms/${room.id}/turns/${turnId}/retry`, headers: { host, origin }, payload: {} });
    return [response.statusCode, response.json()];
  };
  adapter.scripts.push(async () => ({ ok: false, error: 'sin conexión', exitCode: 1 }));
  say('@Ana hola');
  await ended(1);
  const { id } = events('error')[0]!.turn!;
  assert.deepEqual(await refused('otro'), [404, { message: 'Ese turno no se puede reintentar.', code: 'turn_not_retryable' }]);
  moderator.stop(room.id);
  assert.deepEqual(await refused(id), [409, { message: 'La sala está frenada. Escribí algo para que sigan.', code: 'room_stopped' }]);
  say('sigan');
  moderator.setMuted(room.id, ana, true);
  assert.deepEqual(await refused(id), [409, { message: 'Ana está en silencio.', code: 'agent_muted', values: { name: 'Ana' } }]);
  moderator.setMuted(room.id, ana, false);
  rooms.setPaused(room.id, true);
  rooms.retryTurn(room.id, id);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(adapter.turns.length, 1);
  assert.deepEqual(rooms.find(room.id).queue, [ana]);
  moderator.resume(room.id);
  await ended(2);
});

test('con la sala en el tope, un turno fallido no se reintenta', async (t) => {
  const { app, host, origin, room, adapter, addAgent, say, events, ended, status, setRule } = await setUp(t);
  for (const name of ['Ana', 'Beto', 'Carla']) addAgent(name);
  setRule('maxAgentMessagesPerRound', 1);
  adapter.scripts.push(async () => ({ ok: false, error: 'sin conexión', exitCode: 1 }));
  say('@Ana hola');
  await ended(1);
  say('@Beto y @Carla opinen');
  await until(() => status() === 'limit');
  const url = `/api/rooms/${room.id}/turns/${events('error')[0]!.turn!.id}/retry`;
  const response = await app.inject({ method: 'POST', url, headers: { host, origin }, payload: {} });
  assert.deepEqual(
    [response.statusCode, response.json()],
    [409, { message: 'La sala llegó al tope. Escribí algo, o subí o quitá el tope en las reglas.', code: 'room_at_limit' }],
  );
  assert.equal(events('retry').length, 0);
});

test('la comprobación de un agente no pregunta de más', async (t) => {
  const asked: string[] = [];
  class Probe extends FakeAdapter {
    found = true;
    override async detect(): Promise<Detection> {
      asked.push('detect');
      return this.found ? { ok: true, version: '1' } : { ok: false, reason: 'missing', problem: relayed(409, 'No está.') };
    }
    async models() {
      asked.push('models');
      return { uno: 'Uno' };
    }
    async loggedIn() {
      asked.push('loggedIn');
      return null;
    }
  }
  const probe = new Probe();
  const { origin } = await startApp(t, [], [probe]);
  const states = async (query = '') => ((await (await fetch(`${origin}/api/adapters${query}`)).json()) as Json)['claude-code'];

  assert.deepEqual(await states(), { ok: true, version: '1', models: { uno: 'Uno' }, loggedIn: null });
  asked.length = 0;
  assert.deepEqual(await states('?sin_modelos'), { ok: true, version: '1', models: null, loggedIn: null });
  assert.deepEqual(asked, ['detect', 'loggedIn']);

  probe.found = false;
  asked.length = 0;
  assert.deepEqual(await states(), { ok: false, reason: 'missing', problem: { message: 'No está.' } });
  assert.deepEqual(asked, ['detect']);
});

test('un programa que no sirve llega a la pantalla con su problema entero y rechaza al agente con el mismo', async (t) => {
  const path = 'C:\\Programas\\claude "x"\n{y} $&';
  class Gone extends FakeAdapter {
    problem = relayed(409, 'No está.');
    override async detect(): Promise<Detection> {
      return { ok: false, reason: 'broken', problem: this.problem };
    }
  }
  const gone = new Gone();
  const { origin, rooms } = await startApp(t, [], [gone]);
  const room = rooms.create('Pruebas');
  const states = async (query: string) => (await (await fetch(`${origin}/api/adapters${query}`)).json()) as Json;
  const add = async (payload: Json, roomId = room.id) => {
    const response = await fetch(`${origin}/api/rooms/${roomId}/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify(payload),
    });
    return [response.status, (await response.json()) as Json] as const;
  };
  const coded = {
    message: `Encontré Claude Code en ${path}, pero no respondió a --version.`,
    code: 'program_no_version',
    values: { program: 'Claude Code', path },
  };
  const unavailable = { message: 'Ese tipo de agente no está disponible.', code: 'agent_kind_unavailable' };

  for (const query of ['', '?sin_modelos']) {
    gone.problem = relayed(409, 'No está.');
    assert.deepEqual(await states(query), {
      'claude-code': { ok: false, reason: 'broken', problem: { message: 'No está.' } },
      codex: { ok: false, reason: 'missing', problem: unavailable },
    });
    gone.problem = refusal(409, 'program_no_version', { program: 'Claude Code', path });
    assert.deepEqual((await states(query))['claude-code'], { ok: false, reason: 'broken', problem: coded });
  }

  assert.deepEqual(await add({ name: 'Claude', adapter: 'claude-code', model: null }), [409, coded]);
  assert.deepEqual(await add({ name: 'con espacio', adapter: 'claude-code', model: null }), [409, coded], 'antes que el nombre, se mira el programa');
  assert.deepEqual(await add({ name: 'Codex', adapter: 'codex', model: null }), [409, unavailable]);
  assert.equal((await add({ name: 'Claude', adapter: 'claude-code', model: 'con espacio' }))[0], 400, 'antes que el programa, se mira el pedido');
  const [status, missing] = await add({ name: 'Claude', adapter: 'claude-code', model: null }, 'no-existe');
  assert.deepEqual([status, missing.code], [404, 'room_not_found'], 'antes que el programa, se mira la sala');
  gone.problem = relayed(409, 'No está.');
  assert.deepEqual(await add({ name: 'Claude', adapter: 'claude-code', model: null }), [409, { message: 'No está.' }]);
  assert.equal(rooms.find(room.id).participants.length, 1);
});
