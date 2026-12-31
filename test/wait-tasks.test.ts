import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Agents } from '../src/server/agents.ts';
import { openDatabase } from '../src/server/db.ts';
import { startServer } from '../src/server/server.ts';
import { EndedWaits, OpenWaits } from '../src/server/wait-tasks.ts';
import { texts } from '../src/shared/texts/index.ts';
import { callWithTasks, freePort, onEnd, tempDir, until, type TaskCaller } from './helpers.ts';

type Json = Record<string, any>;

async function start(t: TestContext) {
  const dataDir = tempDir(t);
  const port = await freePort();
  let server = await startServer({ dataDir, port, offeredLanguages: ['es'] });
  onEnd(t, () => server.close());

  const rpc = (method: string, params: Json, name: string, caller?: TaskCaller) => callWithTasks(`http://127.0.0.1:${port}`, method, params, name, caller);
  const contentOf = ({ content, isError }: Json): Json => (isError ? { error: content[0].text } : JSON.parse(content[0].text));
  const tool = async (name: string, args: Json, caller?: TaskCaller): Promise<Json> => {
    const { result } = await rpc('tools/call', { name, arguments: args }, name, caller);
    return result.resultType === 'task' ? result : contentOf(result);
  };

  const room = server.rooms.create('Espera');
  server.rooms.setRules(room.id, { responders: 'mentioned' });
  const join = async (name: string) => {
    const { key } = await tool('room_join', { room: room.id, name });
    const call = (toolName: string, args: Json = {}, caller?: TaskCaller) => tool(toolName, { room: room.id, key, ...args }, caller);
    const participant = () => server.rooms.find(room.id).participants.find((one) => one.name === name)!;
    await call('read');
    return { key: key as string, call, id: participant().id, isListening: () => participant().presence!.waiting };
  };
  return {
    room,
    join,
    get rooms() {
      return server.rooms;
    },
    say: (body: string) => server.rooms.postMessage({ roomId: room.id, author: 'human', body, clientId: crypto.randomUUID() }).event,
    async check(taskId: string, caller?: TaskCaller) {
      const { result, error } = await rpc('tasks/get', { taskId }, taskId, caller);
      return error ? { error } : { status: result.status, ...(result.result && contentOf(result.result)) };
    },
    cancel: (taskId: string) => rpc('tasks/cancel', { taskId }, taskId),
    async restart() {
      await server.close();
      server = await startServer({ dataDir, port, offeredLanguages: ['es'] });
    },
    withAgents<T>(work: (agents: Agents) => T): T {
      const db = openDatabase(`${dataDir}/salas.db`);
      try {
        return work(new Agents(db));
      } finally {
        db.close();
      }
    },
  };
}

test('si el programa admite tareas, wait lo deja libre en el acto y solo avisa cuando lo convocan', async (t) => {
  const { room, join, say, check } = await start(t);
  const ana = await join('Ana');
  const task = await ana.call('wait');
  assert.deepEqual([task.status, task.ttlMs, task.pollIntervalMs, ana.isListening()], ['working', null, 3_000, true]);
  say('para nadie en especial');
  assert.deepEqual(await check(task.taskId), { status: 'working' });

  say('@Ana hola');
  const { status, next } = await check(task.taskId);
  assert.equal(status, 'completed');
  assert.match(next, new RegExp(`«${room.name}».*Leé con read.*volvé a llamar a wait\\. `));
  assert.equal(ana.isListening(), false);

  const { events } = await ana.call('read');
  assert.deepEqual(events.map(({ body }: Json) => body).filter(Boolean), ['para nadie en especial', '@Ana hola']);
  const another = await ana.call('wait');
  assert.notEqual(another.taskId, task.taskId);
  assert.deepEqual(await check(another.taskId), { status: 'working' });
});

test('si el programa no admite tareas, o la espera es corta, wait contesta como siempre', async (t) => {
  const { join } = await start(t);
  const ana = await join('Ana');
  assert.deepEqual((await ana.call('wait', { timeout: 0.05 }, { capable: false })).events, []);
  assert.deepEqual((await ana.call('wait', { timeout: 0.05 })).events, []);
  const past = new Date(0).toISOString();
  assert.match((await ana.call('wait', { until: past }, { capable: false })).next, /seguí escuchando como antes de pedirlo/);
  assert.match((await ana.call('wait', { until: past })).next, /seguí escuchando con wait sin timeout ni until/);
  assert.match((await ana.call('wait', { timeout: 601 })).error, /timeout/);
  assert.match((await ana.call('wait', { key: 'otra' })).error, /no es válida/);
});

test('lo que ya estaba para leer se entrega en el acto, sin tarea', async (t) => {
  const { join, say } = await start(t);
  const ana = await join('Ana');
  say('@Ana hola');
  const { taskId, events } = await ana.call('wait');
  assert.deepEqual([taskId, events.at(-1).body], [undefined, '@Ana hola']);
});

test('una espera que terminó sigue terminada, y dice lo mismo, aunque la app se reinicie o el chat ya haya leído', async (t) => {
  const { join, say, check, restart } = await start(t);
  const ana = await join('Ana');
  const { taskId } = await ana.call('wait');
  say('@Ana hola');
  const first = await check(taskId);
  assert.equal(first.status, 'completed');
  await restart();
  assert.deepEqual(await check(taskId), first);
  await ana.call('read');
  assert.deepEqual(await check(taskId), first);
});

test('una espera sigue viva si la app se reinicia en el medio', async (t) => {
  const { join, say, check, restart } = await start(t);
  const ana = await join('Ana');
  const { taskId } = await ana.call('wait');
  await restart();
  assert.equal(ana.isListening(), false);
  assert.deepEqual(await check(taskId), { status: 'working' });
  assert.equal(ana.isListening(), true);
  say('@Ana hola');
  assert.equal((await check(taskId)).status, 'completed');
});

test('archivar termina la espera y pide dejar de escuchar, aunque la restauren y la app se reinicie antes de la consulta', async (t) => {
  const opened = await start(t);
  const { room, join, say, check, restart } = opened;
  const [ana, beto] = [await join('Ana'), await join('Beto')];
  const early = await beto.call('wait');
  say('@Beto hola');
  await beto.call('read');
  const { taskId } = await ana.call('wait');
  opened.rooms.setArchived(room.id, true);
  const ended = { status: 'completed', error: texts().errors.wait_archived };
  assert.deepEqual(await check(taskId), ended);
  assert.deepEqual(await ana.call('wait'), { error: texts().errors.wait_archived });

  opened.rooms.setArchived(room.id, false);
  await restart();
  assert.deepEqual(await check(taskId), ended);
  assert.match((await check(early.taskId)).next, /Leé con read/);
  assert.equal((await check((await ana.call('wait')).taskId)).status, 'working');
});

test('entre archivar y una convocatoria cuenta lo que pasó antes, aunque las dos tengan la misma hora', async (t) => {
  const opened = await start(t);
  const { room, join, say, check, restart } = opened;
  const ana = await join('Ana');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const archiveAndRestore = () => [true, false].forEach((archived) => opened.rooms.setArchived(room.id, archived));

  const cut = (await ana.call('wait')).taskId;
  archiveAndRestore();
  say('@Ana hola');
  const over = { status: 'completed', error: texts().errors.wait_archived };
  assert.deepEqual(await check(cut), over);
  await restart();
  assert.deepEqual(await check(cut), over);

  await ana.call('read');
  const called = (await ana.call('wait')).taskId;
  say('@Ana seguí');
  archiveAndRestore();
  assert.match((await check(called)).next, /Leé con read/);
});

test('levantar un freno termina la espera, aunque lo vuelvan a frenar antes de la consulta', async (t) => {
  const { rooms, room, join, say, check } = await start(t);
  const ana = await join('Ana');
  say('@Ana investigá esto');
  await ana.call('read');
  const brakes: ((on: boolean) => void)[] = [
    (on) => rooms.setPaused(room.id, on),
    (on) => rooms.setMuted(room.id, ana.id, on),
  ];
  for (const brake of brakes) {
    const before = await ana.call('wait');
    brake(true);
    const during = await ana.call('wait');
    const statuses = async () => [(await check(before.taskId)).status, (await check(during.taskId)).status];
    assert.deepEqual(await statuses(), ['working', 'working']);
    brake(false);
    brake(true);
    assert.deepEqual(await statuses(), ['completed', 'completed']);
    brake(false);
    await ana.call('read');
    say('@Ana seguí');
    await ana.call('read');
  }
});

test('una espera con plazo termina a su hora, y una novedad posterior no cuenta', async (t) => {
  const { join, say, check } = await start(t);
  const ana = await join('Ana');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const byTimeout = await ana.call('wait', { timeout: 60 });
  const byTime = await ana.call('wait', { timeout: 600, until: new Date(Date.now() + 60_000).toISOString() });
  t.mock.timers.tick(59_000);
  assert.deepEqual([await check(byTimeout.taskId), await check(byTime.taskId)], [{ status: 'working' }, { status: 'working' }]);
  t.mock.timers.tick(2_000);
  say('@Ana llegó tarde');
  for (const { taskId } of [byTimeout, byTime]) {
    const { status, reason, next } = await check(taskId);
    assert.deepEqual([status, reason], ['completed', 'timeout']);
    assert.match(next, /seguí escuchando con wait sin timeout ni until/);
  }
});

test('si lo convocan antes del plazo, el aviso trae la hora en que vencía, aunque la consulta llegue tarde', async (t) => {
  const { join, say, check } = await start(t);
  const ana = await join('Ana');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const at = new Date(Date.now() + 60_000).toISOString();
  const { taskId } = await ana.call('wait', { until: at });
  t.mock.timers.tick(5_000);
  say('@Ana hola');
  t.mock.timers.tick(90_000);
  const { reason, next } = await check(taskId);
  assert.deepEqual([reason, /until=(\S+Z)\./.exec(next)?.[1]], [undefined, at]);
  await ana.call('read');
  const again = await ana.call('wait', { until: at });
  assert.deepEqual([again.taskId, again.reason], [undefined, 'timeout']);
});

test('salir de la sala termina la espera, y volver a entrar no la revive', async (t) => {
  const { join, check } = await start(t);
  const ana = await join('Ana');
  const seen = await ana.call('wait');
  const unseen = await ana.call('wait');
  await ana.call('room_leave');
  assert.equal((await check(seen.taskId)).error, texts().errors.room_left);
  await ana.call('room_join');
  assert.equal((await check(seen.taskId)).error, texts().errors.room_left);
  assert.equal((await check(unseen.taskId)).error, texts().errors.wait_rejoined);
  const { taskId: another } = await ana.call('wait');
  assert.deepEqual(await check(another), { status: 'working' });
});

test('una espera solo se consulta con su id, la credencial que la pidió y un programa que admita tareas', async (t) => {
  const { join, check, withAgents } = await start(t);
  const ana = await join('Ana');
  const beto = await join('Beto');
  const { taskId } = await ana.call('wait');
  const codeOf = async (id: string, caller?: TaskCaller) => (await check(id, caller)).error?.code;
  assert.equal(await codeOf(taskId, { token: ana.key }), undefined);
  assert.equal(await codeOf(taskId, { token: beto.key }), -32602);
  assert.equal(await codeOf(taskId, { capable: false }), -32021);
  assert.equal(await codeOf(`${taskId.startsWith('A') ? 'B' : 'A'}${taskId.slice(1)}`), -32602);
  assert.equal(await codeOf('cualquiera'), -32602);
  const managed = withAgents((agents) => agents.ensureManaged('Claude', 'claude-code', null));
  const forged = Buffer.from(taskId, 'base64url');
  Buffer.from(managed.replaceAll('-', ''), 'hex').copy(forged, 16);
  assert.equal(await codeOf(forged.toString('base64url')), -32602);

  const key = withAgents((agents) => agents.renewToken('Ana').token);
  assert.equal(await codeOf(taskId), -32602);
  assert.equal((await ana.call('wait', { key })).status, 'working');
});

test('varias esperas del mismo agente se enteran todas, y desde la cuarta contesta la de siempre', async (t) => {
  const { rooms, join, say, check } = await start(t);
  const ana = await join('Ana');
  const usual = t.mock.method(rooms, 'waitForUnread');
  const tasks = [await ana.call('wait'), await ana.call('wait'), await ana.call('wait')];
  assert.equal(usual.mock.callCount(), 0);
  const fourth = ana.call('wait');
  await until(() => usual.mock.callCount() === 1);
  say('@Ana hola');
  assert.equal((await fourth).events.at(-1).body, '@Ana hola');
  assert.equal(new Set(tasks.map(({ taskId }) => taskId)).size, 3);
  for (const { taskId } of tasks) assert.equal((await check(taskId)).status, 'completed');
  assert.equal((await ana.call('wait')).status, 'working');
});

test('dos esperas pedidas en el mismo instante son distintas, y cancelar una no toca la otra', async (t) => {
  const { join, check, cancel } = await start(t);
  const ana = await join('Ana');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const [first, second] = [await ana.call('wait'), await ana.call('wait')];
  assert.notEqual(first.taskId, second.taskId);
  await cancel(first.taskId);
  assert.equal(ana.isListening(), true);
  assert.deepEqual(await check(second.taskId), { status: 'working' });
});

test('una espera cancelada no vuelve, aunque después lo convoquen', async (t) => {
  const { join, say, check, cancel } = await start(t);
  const ana = await join('Ana');
  const { taskId } = await ana.call('wait');
  assert.equal((await cancel(taskId)).error, undefined);
  assert.equal(ana.isListening(), false);
  say('@Ana hola');
  assert.deepEqual([await check(taskId), ana.isListening()], [{ status: 'cancelled' }, false]);
});

test('lo que una espera ya contestó no cambia, aunque el reloj retroceda, la sala cambie de nombre o la cancelen', async (t) => {
  const { rooms, room, join, say, check, cancel } = await start(t);
  const ana = await join('Ana');
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  const due = await ana.call('wait', { timeout: 60 });
  const called = await ana.call('wait');
  t.mock.timers.setTime(now + 60_001);
  say('@Ana hola');
  const answers = [await check(due.taskId), await check(called.taskId)];
  assert.deepEqual(answers.map(({ status, reason }) => [status, reason]), [['completed', 'timeout'], ['completed', undefined]]);

  t.mock.timers.setTime(now + 59_000);
  rooms.rename(room.id, 'Otro nombre');
  await cancel(called.taskId);
  assert.deepEqual([await check(due.taskId), await check(called.taskId)], answers);
});

test('una espera solo se reconoce por el id tal como lo dio la app, no por otra forma de escribirlo', async (t) => {
  const { join, check, cancel } = await start(t);
  const { taskId } = await (await join('Ana')).call('wait');
  await cancel(taskId);
  const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const twins = [`${taskId}=`, taskId.slice(0, -1) + digits[digits.indexOf(taskId.at(-1)!) + 1]];
  for (const twin of twins) assert.equal((await check(twin)).error?.code, -32602, twin);
  assert.deepEqual(await check(taskId), { status: 'cancelled' });
});

// Con tres esperas abiertas, la cuarta bloquea como siempre: si cancelar dejara de terminarlas, sin plazo la suite no terminaría.
test('una espera terminada no vuelve a escuchar, aunque la app ya no recuerde cómo terminó', { timeout: 60_000 }, async (t) => {
  const { join, check, cancel } = await start(t);
  const [ana, beto] = [await join('Ana'), await join('Beto')];
  const [open, ended, late] = [await ana.call('wait'), await ana.call('wait'), await beto.call('wait')];
  await cancel(ended.taskId);
  await Promise.all([1, 2].map(async () => {
    for (let i = 0; i < 251; i++) {
      await cancel((await beto.call('wait')).taskId);
      if (i % 50 === 0) await Promise.all([check(open.taskId), check(late.taskId)]);
    }
  }));
  await cancel(late.taskId);
  assert.equal((await check(ended.taskId)).error.code, -32602);
  assert.equal((await cancel(ended.taskId)).error.code, -32602);
  assert.deepEqual([await check(open.taskId), await check(late.taskId)], [{ status: 'working' }, { status: 'cancelled' }]);
});

test('lo que se olvida de una espera no alcanza a las que empezaron después ni a las de otro ingreso', () => {
  const ended = new EndedWaits(2);
  const taskOf = (joinSeq: number, startedAt: number) => ({ roomId: 'sala', agentId: 'Ana', joinSeq, since: 1, startedAt, until: null });
  ended.keep('a', taskOf(1, 20), { status: 'cancelled' });
  ended.keep('b', taskOf(1, 10), { status: 'cancelled' });
  ended.keep('a', taskOf(1, 20), { status: 'cancelled' });
  assert.deepEqual([ended.endingOf('a'), ended.mayHaveForgotten(taskOf(1, 5))], [{ status: 'cancelled' }, false]);
  ended.keep('c', taskOf(2, 30), { status: 'cancelled' });
  ended.keep('d', taskOf(2, 40), { status: 'cancelled' });
  assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => ended.endingOf(id)?.status), [undefined, undefined, 'cancelled', 'cancelled']);
  assert.deepEqual([taskOf(1, 20), taskOf(1, 21), taskOf(2, 5)].map((task) => ended.mayHaveForgotten(task)), [true, false, false]);
});

test('una espera que nadie consulta se da por terminada sola', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ended: string[] = [];
  const waits = new OpenWaits(12_000, ({ agentId }) => () => ended.push(agentId));
  const taskOf = (agentId: string) => ({ roomId: 'sala', agentId, joinSeq: 1, since: 1, startedAt: 0, until: null });
  waits.keep('a', taskOf('Ana'));
  waits.keep('b', taskOf('Beto'));
  t.mock.timers.tick(9_000);
  waits.keep('a', taskOf('Ana'));
  t.mock.timers.tick(3_000);
  assert.deepEqual([ended, waits.count('sala', 'Ana'), waits.count('sala', 'Beto')], [['Beto'], 1, 0]);
  t.mock.timers.tick(9_000);
  waits.drop('a');
  assert.deepEqual(ended, ['Beto', 'Ana']);
});
