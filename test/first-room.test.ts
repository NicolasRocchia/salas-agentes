import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Detection } from '../src/server/adapters/adapter.ts';
import { refusal, RequestError } from '../src/server/errors.ts';
import { createFirstRoom } from '../src/server/first-room.ts';
import { connect, startApp, until } from './helpers.ts';
import { FakeAdapter, type Json } from './moderator-setup.ts';

class Probe extends FakeAdapter {
  found = true;
  problem = new RequestError(409, 'No está.');
  session: boolean | null = true;
  gate: Promise<void> | null = null;
  detections = 0;

  override async detect(): Promise<Detection> {
    this.detections++;
    await this.gate;
    return this.found ? { ok: true, version: '1' } : { ok: false, reason: 'missing', problem: this.problem };
  }

  async loggedIn() {
    return this.session;
  }
}

const posting = (origin: string) => async (payload: Json) => {
  const response = await fetch(`${origin}/api/first-room`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify(payload),
  });
  return { status: response.status, body: (await response.json()) as Json };
};

async function setup(t: TestContext) {
  const probe = new Probe();
  const codex = new Probe('codex');
  const started = await startApp(t, [], [probe, codex]);
  const agentNames = () =>
    (started.db.prepare(`SELECT name FROM agents WHERE adapter NOT IN ('human', 'system') ORDER BY name`).all() as Json[])
      .map(({ name }) => name);
  return { ...started, probe, codex, post: posting(started.origin), agentNames };
}

const attempt = (changes: Json = {}) => ({ clientId: randomUUID(), name: 'Primera sala', adapter: 'claude-code', ...changes });

test('la primera sala nace con el agente adentro y no arranca ningún turno', async (t) => {
  const { app, host, rooms, probe, post } = await setup(t);
  const published: string[] = [];
  rooms.subscribe((message) => published.push(message.type === 'room' ? `room:${message.room.participants.length}` : message.type));

  const { status, body } = await post(attempt({ name: '  Primera sala  ' }));
  assert.equal(status, 201);
  assert.equal(body.agentName, 'Claude');
  assert.equal(body.room.name, 'Primera sala');
  assert.deepEqual(body.room.participants.map(({ adapter, model }: Json) => [adapter, model]), [['human', null], ['claude-code', 'sonnet']]);
  assert.deepEqual(published, ['room:2', 'event', 'event']);

  const tab = await connect(t, app, host);
  tab.subscribe(body.room.id);
  await until(() => tab.events().length === 2);
  assert.deepEqual(tab.events().map(({ type }) => type), ['join', 'join']);
  assert.equal(probe.turns.length, 0);
});

test('a un programa sin la sesión iniciada le corresponde su propio aviso, con su código', async (t) => {
  const { rooms, probe, codex, post } = await setup(t);
  probe.session = false;
  codex.session = false;

  assert.deepEqual(await post(attempt()), {
    status: 409,
    body: { message: 'Falta iniciar sesión en Claude Code: abrí una terminal, corré "claude" y usá /login.', code: 'claude_code_logged_out' },
  });
  assert.deepEqual(await post(attempt({ adapter: 'codex' })), {
    status: 409,
    body: { message: 'Falta iniciar sesión en Codex: abrí una terminal y corré "codex login".', code: 'codex_logged_out' },
  });
  assert.equal(rooms.list().length, 0);
});

test('repetir el mismo intento devuelve la misma sala, también si llegan a la vez', async (t) => {
  const { rooms, probe, post, agentNames } = await setup(t);
  let open!: () => void;
  probe.gate = new Promise((resolve) => (open = resolve));
  const same = attempt();

  const both = Promise.all([post(same), post(same)] as const);
  await until(() => probe.detections === 1);
  open();
  const [first, second] = await both;
  const third = await post(same);

  assert.deepEqual([first.status, second.status, third.status], [201, 201, 201]);
  assert.equal(second.body.room.id, first.body.room.id);
  assert.equal(third.body.room.id, first.body.room.id);
  assert.equal(rooms.list().length, 1);
  assert.deepEqual(agentNames(), ['Claude']);
  assert.equal(probe.detections, 1);
});

test('el reintento devuelve la sala como está ahora, no como nació', async (t) => {
  const { rooms, post } = await setup(t);
  const same = attempt();
  const { body } = await post(same);
  rooms.leave(body.room.id, body.room.participants[1].id, 'human');

  const again = await post(same);
  assert.equal(again.body.room.id, body.room.id);
  assert.equal(again.body.room.participants.length, 1);
});

test('la misma clave con otros datos se rechaza', async (t) => {
  const { rooms, post } = await setup(t);
  const same = attempt();
  await post(same);

  assert.deepEqual(await post({ ...same, name: 'Otra' }), {
    status: 409,
    body: { message: 'Ese intento corresponde a otra sala.', code: 'first_room_attempt_other' },
  });
  assert.equal(rooms.list().length, 1);
});

test('con 256 intentos sin terminar no acepta otro, y vuelve a aceptar cuando terminan', async (t) => {
  const { agents, rooms, moderator, probe } = await setup(t);
  const create = createFirstRoom(agents, rooms, moderator);
  const tryOnce = () => create(randomUUID(), 'Primera sala', 'claude-code');
  let open!: () => void;
  probe.gate = new Promise((resolve) => (open = resolve));
  probe.found = false;
  const unfinished = Array.from({ length: 256 }, () => tryOnce().catch((error: unknown) => error));

  const oneMore = tryOnce();
  open();
  await assert.rejects(oneMore, { statusCode: 429, code: 'first_room_attempts_full' });
  assert.deepEqual([...new Set(await Promise.all(unfinished))], [probe.problem]);
  probe.found = true;
  assert.equal((await tryOnce()).room.name, 'Primera sala');
});

test('si el agente no está listo no queda nada, y la misma clave puede reintentar', async (t) => {
  const { rooms, probe, post, agentNames, dir } = await setup(t);
  const workdirs = () => readdirSync(dir, { recursive: true }).length;
  const before = workdirs();
  const same = attempt();

  probe.found = false;
  assert.deepEqual(await post(same), { status: 409, body: { message: 'No está.' } });
  probe.problem = refusal(409, 'program_not_found', { program: 'Claude Code', command: 'claude' });
  assert.deepEqual(await post(same), {
    status: 409,
    body: {
      message: 'No encontré Claude Code. Instalalo y comprobá que "claude" funcione en una terminal.',
      code: 'program_not_found',
      values: { program: 'Claude Code', command: 'claude' },
    },
  });
  probe.found = true;
  probe.session = false;
  const noSession = await post(same);
  assert.equal(noSession.status, 409);
  assert.match(noSession.body.message, /^Falta iniciar sesión en Claude Code/);
  assert.equal(rooms.list().length, 0);
  assert.deepEqual(agentNames(), []);
  assert.equal(workdirs(), before);

  probe.session = null;
  assert.equal((await post(same)).status, 201);
  assert.equal(rooms.list().length, 1);
});

test('un tipo de agente que esta instalación no sabe lanzar se rechaza con su código', async (t) => {
  const { origin } = await startApp(t, [], [new Probe()]);
  assert.deepEqual(await posting(origin)(attempt({ adapter: 'codex' })), {
    status: 409,
    body: { message: 'Ese tipo de agente no está disponible.', code: 'agent_kind_unavailable' },
  });
});

test('si el alta falla después de crear el agente, se deshace todo', async (t) => {
  const { rooms, agents, db, dir, agentNames } = await setup(t);
  const published: string[] = [];
  rooms.subscribe(({ type }) => published.push(type));

  assert.throws(
    () => rooms.create('Rota', () => {
      agents.insertManaged('Claude', 'claude-code', null);
      throw new Error('falla a propósito');
    }),
    /falla a propósito/,
  );
  assert.throws(() => rooms.create('Rota', () => {
    agents.insertManaged('Claude', 'claude-code', null);
    return 'agente-que-no-existe';
  }));

  assert.equal(rooms.list().length, 0);
  assert.deepEqual(agentNames(), []);
  assert.equal((db.prepare('SELECT COUNT(*) AS total FROM events').get() as Json).total, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS total FROM room_agents').get() as Json).total, 0);
  assert.deepEqual(readdirSync(join(dir, 'salas')), []);
  assert.deepEqual(published, []);
});

test('un nombre ocupado no se reutiliza ni se modifica', async (t) => {
  const { agents, db, post } = await setup(t);
  agents.renameHuman('Claude');
  const kept = agents.ensureManaged('Claude-2', 'claude-code', 'opus');

  const { body } = await post(attempt());
  assert.equal(body.agentName, 'Claude-3');
  assert.notEqual(body.room.participants[1].id, kept);
  assert.equal((db.prepare('SELECT model FROM agents WHERE id = ?').get(kept) as Json).model, 'opus');
});

test('si Salas se está cerrando mientras comprueba el agente, no crea nada', async (t) => {
  const { rooms, moderator, probe, post } = await setup(t);
  let open!: () => void;
  probe.gate = new Promise((resolve) => (open = resolve));

  const pending = post(attempt());
  await until(() => probe.detections === 1);
  await moderator.close();
  open();

  assert.deepEqual(await pending, { status: 409, body: { message: 'Salas se está cerrando.', code: 'first_room_closing' } });
  assert.equal(rooms.list().length, 0);
});

test('rechaza lo que no es un intento válido', async (t) => {
  const { rooms, post } = await setup(t);
  for (const bad of [{ clientId: 'abc' }, { name: '   ' }, { adapter: 'otro' }, { adapter: 'external' }]) {
    assert.equal((await post(attempt(bad))).status, 400, JSON.stringify(bad));
  }
  assert.equal(rooms.list().length, 0);
});
