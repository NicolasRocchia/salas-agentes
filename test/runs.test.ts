import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Run } from '../src/shared/types.ts';
import { buildEnv, runCommand } from '../src/server/command.ts';
import type { RequestError } from '../src/server/errors.ts';
import { Runs } from '../src/server/runs.ts';
import { startServer } from '../src/server/server.ts';
import { setLanguage, texts } from '../src/shared/texts/index.ts';
import { onEnd, openRooms, tempDir, until } from './helpers.ts';
import { setUp as setUpRoom, type FakeTurn, type Json } from './moderator-setup.ts';

const script = (name: string) => `"${process.execPath}" ${name}`;
const TEST = script('prueba.cjs');
const SLOW = script('lento.cjs');

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function setUp(t: TestContext, files: Record<string, string>) {
  const started = await setUpRoom(t);
  const { db, app, host, origin, room, adapter, moderator, rooms, changes, say, dir, addAgent, ended, events } = started;
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  write('.gitignore', 'node_modules\n');
  // Escribe su pid y lanza un hijo: cortar tiene que terminar con los dos.
  write(
    'lento.cjs',
    `const { spawn } = require('node:child_process');
     const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
     require('node:fs').writeFileSync(${JSON.stringify(join(realpathSync.native(dir), 'pids.txt'))}, process.pid + ' ' + child.pid);
     setInterval(() => {}, 1000);`,
  );
  for (const [path, content] of Object.entries(files)) write(path, content);
  execFileSync('git', ['init', '-q', root]);
  const agents = { Ana: addAgent('Ana'), Beto: addAgent('Beto') };
  moderator.setRepo(room.id, root);
  moderator.setEditor(room.id, agents.Ana);

  const request = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object) => {
    const url = `/api/rooms/${room.id}/${path}`;
    const response = await app.inject({ method, url, headers: { host, origin }, ...(payload && { payload }) });
    return { status: response.statusCode, body: response.json() as Json };
  };
  const inTurn = async (work: (turn: FakeTurn) => Promise<unknown>, name = 'Ana') => {
    let failure: unknown;
    adapter.scripts.push(async (turn) => {
      await work(turn).catch((error) => (failure = error));
      await turn.say('listo');
    });
    const before = events('turn_end').length;
    say(`@${name} dale`);
    await ended(before + 1);
    if (failure) throw failure;
  };
  const run = (): Run => rooms.find(room.id).run!;
  const token = () => changes.token(room.id);
  const answer = (action: 'approve' | 'reject' | 'cut', id = run().id) =>
    request('POST', `runs/${id}/${action}`, { token: token() });
  const start = (command = TEST, seen = token()) => request('POST', 'runs', { command, token: seen });
  const accepted = (...commands: string[]) => {
    const insert = db.prepare(
      `INSERT INTO repo_runs (id, room_id, repo, command, state, requested_by, repo_version, created_at)
       VALUES (?, ?, ?, ?, 'passed', ?, 0, '')`,
    );
    for (const command of commands) insert.run(crypto.randomUUID(), room.id, root, command, agents.Ana);
  };
  const finished = () => until(() => !['pending', 'running'].includes(run().state));
  const pids = async () => {
    const file = join(dir, 'pids.txt');
    await until(() => existsSync(file) && / \d+$/.test(readFileSync(file, 'utf8')));
    const found = readFileSync(file, 'utf8').split(' ').map(Number);
    rmSync(file);
    return found;
  };
  return { ...started, root, write, agents, request, inTurn, run, answer, start, token, accepted, finished, pids };
}

const ask = (turn: FakeTurn, command = TEST) => turn.call('repo_run', { command, reason: 'ver si anda' });

test('el editor pide una corrida, la persona acepta y el resultado le da otro turno', async (t) => {
  const started = await setUp(t, {
    'prueba.cjs': `
      const fs = require('node:fs');
      fs.writeFileSync('node_modules/dep/index.js', 'roto');
      fs.writeFileSync('basura.txt', 'x');
      console.log(JSON.stringify({
        nuevo: fs.readFileSync('nuevo.txt', 'utf8'),
        borrado: fs.existsSync('viejo.txt'),
        env: fs.existsSync('.env'),
        paquete: fs.readFileSync('node_modules/interno/index.js', 'utf8'),
        secreto: process.env.SALAS_PRUEBA_SECRETO ?? null,
      }));
      process.exit(3);`,
    'viejo.txt': 'viejo\n',
    '.env': 'CLAVE=1\n',
    'package.json': '{}\n',
    'paquetes/interno/index.js': 'original\n',
    'node_modules/dep/index.js': 'dep\n',
  });
  const { root, inTurn, run, answer, adapter, ended, events, finished, rooms, room, dir } = started;
  symlinkSync(join(root, 'paquetes/interno'), join(root, 'node_modules/interno'), 'junction');
  process.env.SALAS_PRUEBA_SECRETO = 'secreto';
  onEnd(t, () => delete process.env.SALAS_PRUEBA_SECRETO);

  await inTurn(async (turn) => {
    await turn.call('repo_create', { path: 'nuevo.txt', content: 'hola', reason: 'r' });
    const old = await turn.call('repo_read', { path: 'viejo.txt' });
    await turn.call('repo_delete', { path: 'viejo.txt', revision: old.revision, reason: 'r' });
    const inner = await turn.call('repo_read', { path: 'paquetes/interno/index.js' });
    await turn.call('repo_edit', {
      path: 'paquetes/interno/index.js',
      revision: inner.revision,
      old_text: 'original',
      new_text: 'cambiado',
      reason: 'r',
    });
    assert.match((await ask(turn)).next, /Pedido hecho/);
  });
  assert.equal(run().state, 'pending');
  assert.equal(events('turn_end').length, 1);
  assert.equal(existsSync(join(root, 'basura.txt')), false);

  const seen: Json[] = [];
  adapter.scripts.push(async (turn) => {
    seen.push(await turn.call('repo_run_result', {}));
    await turn.say('lo arreglo');
  });
  assert.equal((await answer('approve')).status, 200);
  await finished();
  await ended(2);

  const { output, id, ...result } = seen[0]!;
  assert.equal(id, run().id);
  assert.deepEqual(result, {
    command: TEST,
    state: 'finished',
    exit_code: 3,
    requested_by: 'Ana',
    changed_in_salas_since: false,
  });
  assert.deepEqual(JSON.parse(output), { nuevo: 'hola', borrado: false, env: false, paquete: 'cambiado\n', secreto: null });
  assert.match(adapter.turns.at(-1)!.request.prompt, /terminó con error/);
  assert.equal(readFileSync(join(root, 'node_modules/dep/index.js'), 'utf8'), 'dep\n');
  assert.equal(readFileSync(join(root, 'paquetes/interno/index.js'), 'utf8'), 'original\n');
  assert.deepEqual([existsSync(join(root, 'basura.txt')), existsSync(join(root, 'viejo.txt'))], [false, true]);
  await until(() => readdirSync(join(dir, 'corridas')).length === 0);
  assert.equal(rooms.find(room.id).pendingChanges, 3);
});

test('en la copia se puede ejecutar un script que editó el agente', { skip: process.platform === 'win32' }, async (t) => {
  const { root, inTurn, accepted, start, finished, run, request } = await setUp(t, { 'revisar.sh': '#!/bin/sh\necho antes\n' });
  chmodSync(join(root, 'revisar.sh'), 0o755);
  await inTurn(async (turn) => {
    const { revision } = await turn.call('repo_read', { path: 'revisar.sh' });
    await turn.call('repo_edit', { path: 'revisar.sh', revision, old_text: 'antes', new_text: 'después', reason: 'r' });
  });
  accepted('./revisar.sh');
  await start('./revisar.sh');
  await finished();
  assert.equal((await request('GET', `runs/${run().id}/output`)).body.output, 'después');
});

test('en la copia, un programa de node_modules encuentra sus archivos y no toca los originales', { skip: process.platform === 'win32' }, async (t) => {
  const { root, accepted, start, finished, run, request } = await setUp(t, {
    'node_modules/dep/bin/dep.js': "#!/usr/bin/env node\nrequire('../lib/dep.js');\n",
    'node_modules/dep/lib/dep.js': "require('node:fs').writeFileSync(process.argv[1], 'roto');\nconsole.log('dep');\n",
  });
  const program = join(root, 'node_modules/dep/bin/dep.js');
  chmodSync(program, 0o755);
  mkdirSync(join(root, 'node_modules/.bin'));
  symlinkSync('../dep/bin/dep.js', join(root, 'node_modules/.bin/dep'));
  accepted('./node_modules/.bin/dep');
  await start('./node_modules/.bin/dep');
  await finished();
  assert.equal((await request('GET', `runs/${run().id}/output`)).body.output, 'dep');
  assert.match(readFileSync(program, 'utf8'), /^#!/);
});

test('una suite sin tests termina sin error y al editor le llega el hecho, no un veredicto', async (t) => {
  const empty = `"${process.execPath}" --test --test-reporter=tap`;
  const { inTurn, answer, adapter, finished, run, ended, events } = await setUp(t, {});
  await inTurn((turn) => ask(turn, empty));
  const seen: Json[] = [];
  adapter.scripts.push(async (turn) => {
    seen.push(await turn.call('repo_run_result', {}));
    await turn.say('visto');
  });
  assert.equal((await answer('approve')).status, 200);
  await finished();
  await ended(2);

  assert.equal(run().state, 'passed');
  const { output, state, exit_code, changed_in_salas_since } = seen[0]!;
  assert.match(output, /# tests 0/);
  assert.deepEqual([state, exit_code, changed_in_salas_since], ['finished', 0, false]);
  const told = events('run_end').at(-1)!.body!;
  assert.match(told, /terminó sin error en .+ \(código 0\)\.$/);
  const { prompt } = adapter.turns.at(-1)!.request;
  assert.match(prompt, /"state":"finished","exit_code":0/);
  assert.doesNotMatch(`${told}\n${prompt}`, /terminó bien|"state":"passed"/);
});

test('solo el agente elegido edita y pide corridas; los demás leen y revisan', async (t) => {
  const { inTurn, request, agents, rooms, room, codex, addAgent } = await setUp(t, { 'a.ts': 'a\n', 'prueba.cjs': '' });
  await inTurn((turn) => turn.call('repo_create', { path: 'b.ts', content: 'b\n', reason: 'r' }));
  await inTurn(async (turn) => {
    assert.equal((await turn.call('repo_read', { path: 'a.ts' })).revision, undefined);
    assert.match((await turn.call('repo_changes', { path: 'b.ts' })).diff, /\+b/);
    for (const tool of ['repo_create', 'repo_run']) await assert.rejects(turn.call(tool, {}));
    assert.match(turn.request.prompt, /la persona eligió a Ana para editar/);
  }, 'Beto');

  const external = addAgent('Afuera', room.id, 'externo');
  assert.equal((await request('PUT', 'repo/editor', { agentId: external })).status, 400);
  assert.equal((await request('PUT', 'repo/editor', { agentId: 'nadie' })).status, 400);
  assert.equal((await request('PUT', 'repo/editor', { agentId: 'human' })).status, 400);
  assert.equal((await request('PUT', 'repo/editor', { agentId: agents.Beto })).body.editor, agents.Beto);
  assert.equal(rooms.session(room.id, agents.Ana), null);
  await inTurn(async (turn) => {
    const { revision } = await turn.call('repo_read', { path: 'b.ts' });
    assert.ok((await turn.call('repo_edit', { path: 'b.ts', revision, old_text: 'b', new_text: 'c', reason: 'r' })).revision);
  }, 'Beto');
  await inTurn((turn) => assert.rejects(turn.call('repo_create', { path: 'x.ts', content: 'x', reason: 'r' })));
  assert.equal((await request('PUT', 'repo/editor', { agentId: null })).body.pendingChanges, 1);
  assert.equal(codex.turns.length, 0);
});

test('el OK vale para una sola corrida y para esa versión de los cambios', async (t) => {
  const { inTurn, run, answer, start, token, finished, ended, events, app, host, room } = await setUp(t, {
    'prueba.cjs': 'console.log("ok")',
  });
  await inTurn(async (turn) => {
    await ask(turn);
    await turn.call('repo_create', { path: 'despues.ts', content: 'x', reason: 'r' });
  });
  const stale = run().id;
  assert.match((await answer('approve')).body.message, /ya no son los del pedido/);

  await inTurn((turn) => ask(turn));
  assert.match((await answer('approve', stale)).body.message, /no está vigente/);
  const withoutOrigin = await app.inject({
    method: 'POST',
    url: `/api/rooms/${room.id}/runs/${run().id}/approve`,
    headers: { host },
  });
  assert.equal(withoutOrigin.statusCode, 403);
  assert.equal((await answer('reject')).body.run.state, 'rejected');
  assert.equal((await answer('approve')).status, 409);
  assert.equal(events('turn_end').length, 2);

  await inTurn((turn) => ask(turn));
  assert.equal((await answer('approve')).status, 200);
  assert.equal((await answer('approve')).status, 409);
  await finished();
  assert.equal(run().state, 'passed');
  await ended(4);
  const seen = token();
  await inTurn((turn) => turn.call('repo_create', { path: 'otro.ts', content: 'x', reason: 'r' }));
  assert.match((await start(TEST, seen)).body.message, /ya no son los que estabas viendo/);
});

test('el editor propone cualquier comando legible, y Probar ofrece solo los que la persona aceptó', async (t) => {
  const { inTurn, run, answer, start, finished, ended, rooms, room, runs, moderator } = await setUp(t, { 'prueba.cjs': '' });
  const commands = () => rooms.find(room.id).commands;
  const invalid = 'El comando tiene que ir en una sola línea, sin caracteres invisibles ni espacios especiales, y con hasta 300 caracteres.';
  await inTurn(async (turn) => {
    for (const command of ['npm test\r\ndel x', 'npm test\u2028del x', 'npm\u202E tset', 'npm\u200B test', 'node a\u034F.cjs', 'npm\u00A0test', 'npm\u2800test', '  ']) {
      assert.equal((await ask(turn, command)).error, invalid, JSON.stringify(command));
    }
    assert.ok((await ask(turn, 'x'.repeat(301))).error);
    assert.throws(() => runs.request(moderator.turnByToken(turn.request.token)!, 'x'.repeat(301), 'r'), { statusCode: 409, code: 'run_command_invalid', values: { max: 300 } });
    assert.equal(run(), null);
    assert.match((await ask(turn, '  echo "año" & echo b  ')).next, /Pedido hecho/);
  });
  assert.equal(run().command, 'echo "año" & echo b');
  assert.deepEqual(commands(), []);
  await answer('reject');
  assert.deepEqual(commands(), []);
  assert.match((await start('echo "año" & echo b')).body.message, /no aceptaste/);

  await inTurn((turn) => ask(turn));
  await answer('approve');
  await finished();
  await ended(3);
  assert.deepEqual(commands(), [TEST]);
  assert.equal((await start()).status, 200);
  await finished();
  assert.deepEqual(commands(), [TEST]);
});

test('cortar termina con todo lo que lanzó la corrida, no despierta a nadie y deja correr otra', async (t) => {
  const { inTurn, start, answer, run, pids, accepted, finished, events, moderator, room, request } = await setUp(t, {
    'prueba.cjs': 'console.log("ok")',
  });
  accepted(TEST);
  await inTurn((turn) => ask(turn, SLOW));
  assert.equal((await answer('approve')).body.run.state, 'running');
  const first = await pids();
  assert.match((await start()).body.message, /Ya hay un comando en curso/);
  await answer('cut');
  await finished();
  assert.equal(run().state, 'cut');
  await until(() => !first.some(isAlive));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(events('turn_start').length, 1);

  assert.equal((await start()).status, 200);
  await finished();
  assert.equal(run().state, 'passed');
  assert.equal((await request('GET', `runs/${run().id}/output`)).body.output, 'ok');

  await start(SLOW);
  const second = await pids();
  moderator.stop(room.id);
  await finished();
  assert.equal(run().state, 'cut');
  await until(() => !second.some(isAlive));
});

test('el editor no pide una corrida si ya terminó su turno ni si hay otra en curso', async (t) => {
  const { inTurn, answer, pids, finished, moderator, runs } = await setUp(t, { 'prueba.cjs': '' });
  const real = (turn: FakeTurn) => moderator.turnByToken(turn.request.token)!;
  const over = { statusCode: 409, code: 'run_request_turn_over' };
  await inTurn(async (turn) => {
    await turn.say('listo');
    assert.equal((await ask(turn)).error, texts().errors.run_request_turn_over);
    assert.throws(() => runs.request(real(turn), TEST, 'r'), over);
  });
  await inTurn(async (turn) => {
    await turn.call('pass', {});
    assert.throws(() => runs.request(real(turn), TEST, 'r'), over);
  });

  await inTurn((turn) => ask(turn, SLOW));
  assert.equal((await answer('approve')).body.run.state, 'running');
  const running = await pids();
  await inTurn(async (turn) => {
    assert.equal((await ask(turn)).error, texts().errors.run_request_running);
    assert.throws(() => runs.request(real(turn), TEST, 'r'), { statusCode: 409, code: 'run_request_running' });
  });
  await answer('cut');
  await finished();
  await until(() => !running.some(isAlive));
});

test('aunque su turno siga abierto, quien dejó de ser el editor no pide una corrida', async (t) => {
  const { inTurn, moderator, rooms, runs, room, agents } = await setUp(t, { 'prueba.cjs': '' });
  await inTurn(async (turn) => {
    // Desde la pantalla, cambiar el editor corta antes su turno: acá se cambia por debajo para llegar a esta defensa.
    rooms.setEditor(room.id, agents.Beto);
    assert.throws(() => runs.request(moderator.turnByToken(turn.request.token)!, TEST, 'r'), { statusCode: 409, code: 'run_request_not_editor' });
  });
});

test('quitar al editor corta su corrida, y el resultado tardío no lo convoca aunque vuelva a editar', async (t) => {
  const { inTurn, answer, run, pids, finished, events, agents, request, addAgent } = await setUp(t, { 'prueba.cjs': '' });
  await inTurn((turn) => ask(turn, SLOW));
  assert.equal((await answer('approve')).body.run.state, 'running');
  const running = await pids();
  assert.equal((await request('DELETE', `agents/${agents.Ana}`)).status, 200);
  addAgent('Ana');
  assert.equal((await request('PUT', 'repo/editor', { agentId: agents.Ana })).status, 200);
  await finished();
  assert.equal(run().state, 'cut');
  await until(() => !running.some(isAlive));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(events('turn_start').length, 1);
});

test('quitar a otro agente no corta la corrida del editor', async (t) => {
  const { inTurn, answer, run, finished, agents, request } = await setUp(t, { 'prueba.cjs': 'setTimeout(() => {}, 300)' });
  await inTurn((turn) => ask(turn));
  assert.equal((await answer('approve')).body.run.state, 'running');
  assert.equal((await request('DELETE', `agents/${agents.Beto}`)).status, 200);
  await finished();
  assert.equal(run().state, 'passed');
});

test('una corrida que no termina se corta sola, y si la app se cierra queda registrada', async (t) => {
  const { db, rooms, changes, room, dir, root, pids, token, accepted } = await setUp(t, {});
  accepted(SLOW);
  const runs = new Runs({ db, rooms, changes, dir: join(realpathSync.native(dir), 'otras'), timeoutMs: 1_500 });
  const state = () => rooms.find(room.id).run!.state;
  runs.startOwn(room.id, SLOW, token());
  const started = await pids();
  await until(() => state() === 'timeout');
  await until(() => !started.some(isAlive));

  const patient = new Runs({ db, rooms, changes, dir: join(realpathSync.native(dir), 'otras') });
  patient.startOwn(room.id, SLOW, token());
  const closing = await pids();
  await patient.close();
  assert.equal(state(), 'lost');
  await until(() => !closing.some(isAlive));
  assert.deepEqual(readdirSync(join(dir, 'otras')), []);

  db.prepare(`UPDATE repo_runs SET state = 'running' WHERE id = ?`).run(rooms.find(room.id).run!.id);
  const leftover = join(dir, 'otras', 'c-viejo');
  mkdirSync(leftover);
  symlinkSync(root, join(leftover, 'enlace'), 'junction');
  const reopened = new Runs({ db, rooms, changes, dir: join(realpathSync.native(dir), 'otras') });
  reopened.recover();
  await reopened.close();
  assert.equal(state(), 'lost');
  assert.equal(existsSync(leftover), false);
  assert.ok(existsSync(join(root, 'lento.cjs')));
});

test('cambiar el repo corta la corrida, retira el pedido y olvida los comandos aceptados', async (t) => {
  const { inTurn, request, run, rooms, room, answer, start, accepted, pids, finished, root } = await setUp(t, { 'prueba.cjs': '' });
  accepted(SLOW);
  await start(SLOW);
  const running = await pids();
  await request('PUT', 'repo', { path: null });
  await finished();
  assert.equal(run().state, 'cut');
  await until(() => !running.some(isAlive));

  const { editor } = (await request('PUT', 'repo', { path: root })).body;
  assert.equal(editor, null);
  await request('PUT', 'repo/editor', { agentId: rooms.find(room.id).participants.find(({ name }) => name === 'Ana')!.id });
  await inTurn((turn) => ask(turn));
  assert.equal((await request('PUT', 'repo', { path: null })).status, 200);
  assert.equal(run().state, 'withdrawn');
  assert.deepEqual([rooms.find(room.id).editor, rooms.find(room.id).commands], [null, []]);
  assert.equal((await answer('approve')).status, 409);
  assert.equal((await start(SLOW)).status, 409);
});

const GONE = { message: 'Ese pedido ya no está vigente.', code: 'run_request_gone' };
const REQUEST_STALE = { message: 'Los cambios ya no son los del pedido. Pedile al agente que lo haga de nuevo.', code: 'run_request_stale' };
const SEEN_STALE = { message: 'Los cambios ya no son los que estabas viendo. Revisalos de nuevo.', code: 'changes_stale' };
const NOT_ACCEPTED = { message: 'Todavía no aceptaste ese comando para este repo.', code: 'run_command_not_accepted' };
const WAITING = { message: 'Primero respondé el pedido del agente para correr un comando.', code: 'run_request_waiting' };
const CLOSING = { message: 'La app se está cerrando.', code: 'app_closing' };
const BLIND = { message: 'Primero tiene que terminar la ronda a ciegas.', code: 'blind_round_running' };
const busyIn = (room: string) => ({ message: `Ya hay un comando en curso en la sala ${room}.`, code: 'run_busy', values: { room } });

async function refusing(t: TestContext) {
  const started = await setUp(t, { 'prueba.cjs': 'console.log("ok")' });
  const { db, rooms, changes, moderator, runs, room, root, dir, agents, adapter, request, events, ended, pids } = started;
  const TOLD = ['run_request', 'run_start', 'run_end', 'run_reject'];
  const state = () => [db.prepare('SELECT * FROM repo_runs ORDER BY rowid').all(), rooms.find(room.id).commands, TOLD.map((type) => events(type).map(({ body }) => body))];
  const unchanged = async <T>(attempt: () => T | Promise<T>): Promise<T> => {
    const before = state();
    const answer = await attempt();
    assert.deepEqual(state(), before);
    return answer;
  };
  const refused = async (attempt: () => unknown, problem: Json, status = 409) => {
    const sent = () => Promise.resolve().then(attempt).catch(({ statusCode, problem: told }: RequestError) => ({ status: statusCode, body: told }));
    assert.deepEqual(await unchanged(sent), { status, body: problem });
  };

  // Otra instancia sobre la misma base: cerrarla no corta lo que corre en la de la app.
  const closing = new Runs({ db, rooms, changes, dir: join(realpathSync.native(dir), 'otras') });
  await closing.close();

  const other = rooms.create('Otra');
  moderator.setRepo(other.id, root);
  db.prepare(
    `INSERT INTO repo_runs (id, room_id, repo, command, state, requested_by, repo_version, created_at)
     VALUES (?, ?, ?, ?, 'passed', ?, 0, '')`,
  ).run(crypto.randomUUID(), other.id, root, SLOW, agents.Ana);
  let running: number[] = [];
  const elsewhere = {
    room: other.id,
    start: async () => {
      runs.startOwn(other.id, SLOW, changes.token(other.id));
      running = await pids();
    },
    gone: () => until(() => !running.some(isAlive)),
    stop: async () => {
      runs.cut(other.id);
      await until(() => rooms.find(other.id).run!.state === 'cut');
      await elsewhere.gone();
    },
  };

  // Uno de los dos falla: la ronda queda abierta sin ningún turno en curso.
  const openBlindRound = async () => {
    adapter.scripts.push(async (turn) => void (await turn.say('respuesta')), async () => ({ ok: false, error: 'sin conexión', exitCode: 1 }));
    const turns = events('turn_end').length;
    assert.equal((await request('POST', 'messages', { body: 'opinen', clientId: 'ronda', blind: true })).status, 201);
    await ended(turns + 2);
    await until(() => rooms.find(room.id).turn === null);
    assert.deepEqual(Object.values(rooms.find(room.id).blind ?? {}).sort(), ['answered', 'failed']);
  };
  return { ...started, unchanged, refused, closing, elsewhere, openBlindRound };
}

test('cada rechazo al responder un pedido de corrida llega con su código, y gana el que se mira primero', async (t) => {
  const { inTurn, run, request, token, refused, closing, elsewhere, openBlindRound, room, runs } = await refusing(t);
  const approve = (id: string, seen = token()) => request('POST', `runs/${id}/approve`, { token: seen });
  const reject = (id: string) => request('POST', `runs/${id}/reject`);

  await refused(() => approve('ninguno'), GONE);
  await refused(() => reject('ninguno'), GONE);

  await inTurn(async (turn) => {
    await ask(turn);
    await turn.call('repo_create', { path: 'despues.ts', content: 'x', reason: 'r' });
  });
  const old = run().id;
  await refused(() => approve(old), REQUEST_STALE);
  await refused(() => approve(old, 'otro'), REQUEST_STALE);
  assert.equal((await reject(old)).body.run.state, 'rejected');
  await refused(() => approve(old), GONE);
  await refused(() => reject(old), GONE);

  await inTurn((turn) => ask(turn));
  const fresh = run().id;
  await refused(() => approve(old), GONE);
  await refused(() => approve(fresh, 'otro'), SEEN_STALE);
  await refused(() => closing.approve(room.id, fresh, 'otro'), SEEN_STALE);
  await refused(() => closing.approve(room.id, fresh, token()), CLOSING);

  await elsewhere.start();
  await refused(() => approve(fresh), busyIn('Otra'));
  await openBlindRound();
  await refused(() => approve(fresh), BLIND);
  await refused(() => approve(fresh, 'otro'), SEEN_STALE);
  await refused(() => closing.approve(room.id, fresh, token()), CLOSING);
  await elsewhere.stop();
  await refused(() => approve(fresh), BLIND);

  // La app que se cierra todavía tiene activa la corrida de la otra sala: gana el cierre. Rechazar no lanza nada, y no mira el cierre, la ronda ni esa corrida.
  await elsewhere.start();
  const closed = runs.close();
  await refused(() => runs.approve(room.id, fresh, token()), CLOSING);
  runs.reject(room.id, fresh);
  assert.equal(run().state, 'rejected');
  await closed;
  await elsewhere.gone();
});

test('cada rechazo de Probar llega con su código, y gana el que se mira primero', async (t) => {
  const { inTurn, run, start, answer, accepted, token, pids, finished, refused, closing, elsewhere, openBlindRound, room, runs } = await refusing(t);
  const never = script('nunca.cjs');
  // Antes del pedido: una corrida que entra después pasa a ser la última de la sala y lo tapa.
  accepted(TEST, SLOW);

  await refused(() => start(never, 'otro'), SEEN_STALE);
  await refused(() => start(never), NOT_ACCEPTED);
  await refused(() => closing.startOwn(room.id, never, token()), NOT_ACCEPTED);

  await inTurn((turn) => ask(turn));
  await refused(() => start(never), NOT_ACCEPTED);
  await refused(() => start(), WAITING);
  await refused(() => closing.startOwn(room.id, TEST, token()), WAITING);
  await answer('reject');
  await refused(() => closing.startOwn(room.id, TEST, token()), CLOSING);

  assert.equal((await start(SLOW)).status, 200);
  const own = await pids();
  await refused(() => start(), busyIn('Pruebas'));
  await answer('cut');
  await finished();
  assert.equal(run().state, 'cut');
  await until(() => !own.some(isAlive));

  await elsewhere.start();
  await refused(() => start(), busyIn('Otra'));
  await openBlindRound();
  await refused(() => start(), BLIND);
  await refused(() => closing.startOwn(room.id, TEST, token()), CLOSING);
  await elsewhere.stop();
  await refused(() => start(), BLIND);

  // La app que se cierra todavía tiene activa la corrida de la otra sala: gana el cierre.
  await elsewhere.start();
  const closed = runs.close();
  await refused(() => runs.startOwn(room.id, TEST, token()), CLOSING);
  await closed;
  await elsewhere.gone();
});

test('la salida se pide por sala y con el id de la corrida, y cortar no alcanza a otra corrida ni a la de otra sala', async (t) => {
  const { request, start, accepted, finished, run, pids, unchanged, refused, elsewhere, rooms, runs } = await refusing(t);
  const MISSING = { message: 'Ese comando no existe.', code: 'run_missing' };
  accepted(TEST, SLOW);
  assert.equal((await start()).status, 200);
  await finished();
  const done = run().id;
  assert.equal((await request('GET', `runs/${done}/output`)).body.output, 'ok');
  await refused(() => request('GET', 'runs/ninguna/output'), MISSING, 404);

  await elsewhere.start();
  const theirs = rooms.find('Otra').run!.id;
  await refused(() => request('GET', `runs/${theirs}/output`), MISSING, 404);
  await elsewhere.stop();

  assert.equal((await start(SLOW)).status, 200);
  const own = await pids();
  const mine = run().id;
  for (const id of [done, theirs, 'ninguna']) assert.equal((await unchanged(() => request('POST', `runs/${id}/cut`))).status, 200, id);
  await unchanged(() => runs.cut(elsewhere.room, mine));
  await unchanged(() => runs.cut(elsewhere.room));
  // Lo que la app interrumpe al cerrarse queda como perdido: si alguno de esos cortes le hubiera llegado, quedaría como cortado.
  await runs.close();
  assert.equal(run().state, 'lost');
  await until(() => !own.some(isAlive));
});

test('una corrida no escribe fuera de la copia ni ejecuta lo que se borró', async (t) => {
  const { root, write, inTurn, start, accepted, finished, run, request } = await setUp(t, {
    'prueba.cjs': `console.log(require('node:fs').existsSync('node_modules/propio/a.js'))`,
    'node_modules/propio/a.js': 'a\n',
  });
  write('.gitignore', '');
  accepted(TEST);
  const output = async () => (await request('GET', `runs/${run().id}/output`)).body.output;
  await inTurn(async (turn) => {
    const { revision } = await turn.call('repo_read', { path: 'node_modules/propio/a.js' });
    assert.ok((await turn.call('repo_delete', { path: 'node_modules/propio/a.js', revision, reason: 'r' })).deleted);
  });
  await start();
  await finished();
  assert.equal(await output(), 'false');

  const outside = tempDir(t);
  symlinkSync(outside, join(root, 'node_modules/externo'), 'junction');
  await start();
  await finished();
  assert.equal(run().state, 'broken');
  assert.equal(await output(), texts().errors.run_link_outside({ from: join(root, 'node_modules/externo'), target: outside }));
  assert.deepEqual(readdirSync(outside), []);
});

test('el editor puede leer el resultado que motivó su turno aunque después haya habido otra corrida', async (t) => {
  const { inTurn, adapter, answer, start, accepted, finished, rooms, room, moderator, run, ended } = await setUp(t, {
    'prueba.cjs': 'console.log("de los tests"); process.exit(1)',
    'otra.cjs': 'console.log("otra")',
  });
  accepted(script('otra.cjs'));
  await inTurn((turn) => ask(turn));
  const requested = run().id;
  rooms.setPaused(room.id, true);
  await answer('approve');
  await finished();
  await start(script('otra.cjs'));
  await finished();
  const outputs: string[] = [];
  adapter.scripts.push(async (turn) => {
    assert.ok(turn.request.prompt.includes(requested));
    for (const args of [{}, { id: requested }]) outputs.push((await turn.call('repo_run_result', args)).output);
    await turn.say('listo');
  });
  moderator.resume(room.id);
  await ended(2);
  assert.deepEqual(outputs, ['otra', 'de los tests']);
});

test('un nombre con caracteres invisibles no se puede crear', async (t) => {
  const { inTurn } = await setUp(t, {});
  await inTurn(async (turn) => {
    for (const path of ['reporte\u202Etxt.js', 'a\u200B.ts', 'a\u034F.ts', 'a\u00A0b.ts']) {
      assert.match((await turn.call('repo_create', { path, content: 'x', reason: 'r' })).error, /nombres válidos/);
    }
    assert.equal((await turn.call('repo_create', { path: 'año/ñandú 1.ts', content: 'x', reason: 'r' })).path, 'año/ñandú 1.ts');
  });
});

test('la salida conserva los acentos y el código del último comando', async (t) => {
  const dir = tempDir(t);
  const options = { cwd: dir, tempDir: dir, signal: new AbortController().signal };
  const print = process.platform === 'win32' ? `powershell -NoProfile -Command "'acción ñandú'"` : `echo 'acción ñandú'`;
  const result = await runCommand(`${print} && exit 7`, options);
  assert.deepEqual(result, { exitCode: 7, output: 'acción ñandú' });
  assert.equal((await runCommand('exit 1 || echo no', options)).exitCode, 1);
});

test('con el puerto ocupado no se toca la base', async (t) => {
  const { port } = await setUpRoom(t);
  const dataDir = join(tempDir(t), 'datos');
  await assert.rejects(startServer({ dataDir, port }), { code: 'EADDRINUSE' });
  assert.equal(existsSync(dataDir), false);
});

test('el proceso recibe solo las variables necesarias', () => {
  const names = Object.keys(buildEnv('C:\\t'));
  assert.ok(names.includes(process.platform === 'win32' ? 'SystemRoot' : 'HOME'));
  assert.deepEqual(names.filter((name) => /token|password|secret|anthropic|openai|salas|key/i.test(name)), []);
});

test('una sala que estaba en edición conserva sus cambios y queda sin editor', (t) => {
  const dir = tempDir(t);
  const { db, rooms } = openRooms(dir);
  const { id } = rooms.create('Vieja');
  rooms.saveSession(id, 'human', 'sesion-vieja');
  db.exec(`ALTER TABLE rooms DROP COLUMN changes_mark;
    ALTER TABLE rooms DROP COLUMN archived;
    DROP TABLE settings;
    ALTER TABLE metasala_links DROP COLUMN remote_voice;
    ALTER TABLE rooms DROP COLUMN spokesperson;
    DROP TABLE metasala_links;
    ALTER TABLE agents DROP COLUMN guest_convenes;
    ALTER TABLE rooms DROP COLUMN meta;
    ALTER TABLE agents DROP COLUMN guest_room;
    DROP TABLE repo_commits;
    ALTER TABLE rooms DROP COLUMN commit_message;
    ALTER TABLE rooms DROP COLUMN commit_by;
    ALTER TABLE rooms DROP COLUMN commit_version;
    DROP TABLE attachments;
    ALTER TABLE room_agents DROP COLUMN present;
    ALTER TABLE room_agents DROP COLUMN reads_repo;
    DROP TABLE repo_runs;
    ALTER TABLE rooms DROP COLUMN editor;
    ALTER TABLE rooms ADD COLUMN repo_mode TEXT NOT NULL DEFAULT 'read';
    UPDATE rooms SET repo = 'C:\\x', repo_mode = 'edit';
    INSERT INTO repo_changes VALUES ('${id}', 'a.ts', 'a.ts', NULL, x'61', '[]', 'r');
    PRAGMA user_version = 7;`);
  db.close();
  const reopened = openRooms(dir);
  onEnd(t, () => reopened.db.close());
  assert.equal(reopened.rooms.session(id, 'human'), null);
  assert.equal(Buffer.from(reopened.changes.entries(id).get('a.ts')!.content!).toString(), 'a');
  const { editor, pendingChanges, commands, run } = reopened.rooms.find(id);
  assert.deepEqual({ editor, pendingChanges, commands, run }, { editor: null, pendingChanges: 1, commands: [], run: null });
});

test('actualizar retira los pedidos y no ofrece comandos aceptados quién sabe en qué repo', (t) => {
  const dir = tempDir(t);
  const { db, rooms } = openRooms(dir);
  const { id } = rooms.create('Vieja');
  db.exec(`ALTER TABLE rooms DROP COLUMN changes_mark;
    ALTER TABLE rooms DROP COLUMN archived;
    DROP TABLE settings;
    ALTER TABLE metasala_links DROP COLUMN remote_voice;
    ALTER TABLE rooms DROP COLUMN spokesperson;
    DROP TABLE metasala_links;
    ALTER TABLE agents DROP COLUMN guest_convenes;
    ALTER TABLE rooms DROP COLUMN meta;
    ALTER TABLE agents DROP COLUMN guest_room;
    DROP TABLE repo_commits;
    ALTER TABLE rooms DROP COLUMN commit_message;
    ALTER TABLE rooms DROP COLUMN commit_by;
    ALTER TABLE rooms DROP COLUMN commit_version;
    DROP TABLE attachments;
    ALTER TABLE room_agents DROP COLUMN present;
    ALTER TABLE room_agents DROP COLUMN reads_repo;
    ALTER TABLE repo_runs DROP COLUMN repo;
    ALTER TABLE rooms ADD COLUMN commands TEXT NOT NULL DEFAULT '[]';
    UPDATE rooms SET repo = 'C:\\x', commands = '["npm test","npm run build"]';
    INSERT INTO repo_runs (id, room_id, command, state, requested_by, repo_version, created_at)
      VALUES ('a', '${id}', 'npm test', 'passed', 'human', 0, ''), ('b', '${id}', 'npm\u200B start', 'pending', 'human', 0, '');
    PRAGMA user_version = 8;`);
  db.close();
  const reopened = openRooms(dir);
  onEnd(t, () => reopened.db.close());
  const { commands, run } = reopened.rooms.find(id);
  assert.deepEqual([commands, run!.state], [[], 'withdrawn']);
});

const FAILS = script('falla.cjs');

// Lo que tarda una corrida depende del equipo: queda la unidad, que sale del idioma.
async function notes(t: TestContext, duration: RegExp): Promise<string[]> {
  const { db, rooms, changes, room, dir, root, write, inTurn, answer, start, finished, accepted, pids, token } = await setUp(t, {
    'prueba.cjs': 'console.log("ok")',
    'falla.cjs': 'process.exit(3)',
    'node_modules/propio/a.js': 'a\n',
  });
  t.mock.method(console, 'error', () => {});
  const elsewhere = () => new Runs({ db, rooms, changes, dir: join(realpathSync.native(dir), 'otras'), timeoutMs: 1_500 });
  const state = () => rooms.find(room.id).run!.state;
  await inTurn((turn) => ask(turn));
  await answer('reject');
  accepted(TEST, FAILS, SLOW);
  await start();
  await finished();
  await start(FAILS);
  await finished();
  await start(SLOW);
  await pids();
  await answer('cut');
  await finished();
  elsewhere().startOwn(room.id, SLOW, token());
  await pids();
  await until(() => state() === 'timeout');
  const closing = elsewhere();
  closing.startOwn(room.id, SLOW, token());
  await pids();
  await closing.close();
  write('.gitignore', '');
  symlinkSync(tempDir(t), join(root, 'node_modules/externo'), 'junction');
  await start();
  await finished();
  return rooms
    .eventsSince(room.id, 0)
    .filter(({ type }) => ['run_request', 'run_reject', 'run_start', 'run_end'].includes(type))
    .map(({ body }) => body!.replace(duration, '…'));
}

test('cada paso de una corrida deja su aviso entero', async (t) => {
  assert.deepEqual(await notes(t, /\d+ segundos?/), [
    `Ana pidió correr “${TEST}”: ver si anda`,
    `Rechazaste correr “${TEST}”.`,
    `Empezó a correr “${TEST}”.`,
    `“${TEST}” terminó sin error en … (código 0).`,
    `Empezó a correr “${FAILS}”.`,
    `“${FAILS}” terminó con error en … (código 3).`,
    `Empezó a correr “${SLOW}”.`,
    `Cortaste “${SLOW}”.`,
    `Empezó a correr “${SLOW}”.`,
    `Corté “${SLOW}”: pasó 0 minutos sin terminar.`,
    `Empezó a correr “${SLOW}”.`,
    `“${SLOW}” se interrumpió porque la app se cerró.`,
    `Empezó a correr “${TEST}”.`,
    `No se pudo preparar la copia del repo para correr “${TEST}”.`,
  ]);
});

test('con la instalación en inglés, cada paso de una corrida queda escrito en inglés', async (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.deepEqual(await notes(t, /\d+ seconds?/), [
    `Ana asked to run “${TEST}”: ver si anda`,
    `You rejected running “${TEST}”.`,
    `“${TEST}” started running.`,
    `“${TEST}” finished without an error in … (exit code 0).`,
    `“${FAILS}” started running.`,
    `“${FAILS}” finished with an error in … (exit code 3).`,
    `“${SLOW}” started running.`,
    `You stopped “${SLOW}”.`,
    `“${SLOW}” started running.`,
    `“${SLOW}” was stopped: it ran for 0 minutes without finishing.`,
    `“${SLOW}” started running.`,
    `“${SLOW}” was interrupted because the app closed.`,
    `“${TEST}” started running.`,
    `The copy of the repo for running “${TEST}” couldn't be prepared.`,
  ]);
});
