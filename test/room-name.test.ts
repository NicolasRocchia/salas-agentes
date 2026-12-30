import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, onEnd, openRooms, plain, refusalOf, startApp, tempDir, until } from './helpers.ts';

test('renombrar conserva la sala y avisa a dos ventanas sin repetir el historial al reintentar', async (t) => {
  const { app, rooms, host, origin } = await startApp(t);
  const created = rooms.create('Anterior');
  rooms.stop(created.id);
  const before = rooms.find(created.id);
  const history = plain(rooms.eventsSince(created.id, 0));
  const tabs = [await connect(t, app, host), await connect(t, app, host)];
  for (const tab of tabs) tab.subscribe(created.id);
  await until(() => tabs.every((tab) => tab.events().length === history.length));
  const rename = () => app.inject({
    method: 'PUT', url: `/api/rooms/${created.id}/name`, headers: { host, origin },
    payload: { name: '  Nueva sala  ' },
  });

  const response = await rename();
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { ...plain(before), name: 'Nueva sala' });
  await until(() => tabs.every((tab) => tab.received.some((message) =>
    message.type === 'room' && message.room.id === created.id && message.room.name === 'Nueva sala')));
  const stored = plain(rooms.eventsSince(created.id, 0));
  assert.deepEqual(stored.slice(0, -1), history);
  assert.equal(stored.at(-1)!.type, 'notice');
  assert.equal(stored.at(-1)!.author, 'human');
  assert.equal(stored.at(-1)!.body, 'La sala «Anterior» ahora se llama «Nueva sala».');
  for (const tab of tabs) assert.deepEqual(tab.events(), stored);

  assert.equal((await rename()).statusCode, 200);
  assert.deepEqual(rooms.eventsSince(created.id, 0), stored);
  assert.equal(rooms.find('Nueva sala').id, created.id);
});

test('renombrar usa las reglas de creación y conserva la ambigüedad de nombres', async (t) => {
  const { app, rooms, host, origin } = await startApp(t);
  const room = rooms.create('Inicial');
  const headers = { host, origin };
  for (const name of ['', ' \n\t ', 'x'.repeat(81)]) {
    const create = await app.inject({ method: 'POST', url: '/api/rooms', headers, payload: { name } });
    const rename = await app.inject({ method: 'PUT', url: `/api/rooms/${room.id}/name`, headers, payload: { name } });
    assert.equal(create.statusCode, 400);
    assert.equal(rename.statusCode, create.statusCode);
    assert.equal(rooms.find(room.id).name, 'Inicial');
  }
  const name = 'x'.repeat(80);
  rooms.create(name);
  const renamed = await app.inject({ method: 'PUT', url: `/api/rooms/${room.id}/name`, headers, payload: { name } });
  assert.equal(renamed.statusCode, 200);
  assert.equal(renamed.json().id, room.id);
  assert.throws(() => rooms.find(name), /varias salas/);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/rooms/inexistente/name', headers, payload: { name: 'Otra' } })).statusCode, 404);
});

test('nombre e historial se guardan juntos y sobreviven al reinicio', (t) => {
  const dir = tempDir(t);
  const first = openRooms(dir);
  const room = first.rooms.create('Antes');
  const before = first.rooms.eventsSince(room.id, 0);
  let notices = 0;
  first.rooms.subscribe(() => notices++);
  first.db.exec("CREATE TRIGGER falla_nombre BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'falla'); END");
  assert.throws(() => first.rooms.rename(room.id, 'Fallido'), /falla/);
  assert.equal(first.rooms.find(room.id).name, 'Antes');
  assert.deepEqual(first.rooms.eventsSince(room.id, 0), before);
  assert.equal(notices, 0);
  first.db.exec('DROP TRIGGER falla_nombre');
  first.rooms.rename(room.id, 'Después');
  const after = first.rooms.eventsSince(room.id, 0);
  first.db.close();

  const second = openRooms(dir);
  onEnd(t, () => second.db.close());
  assert.equal(second.rooms.find(room.id).name, 'Después');
  assert.deepEqual(second.rooms.eventsSince(room.id, 0), after);
});

test('un agente que usa el nombre anterior sigue en su sala, y nunca pasa a otra que tome ese nombre', (t) => {
  const { db, rooms, agents } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const agent = agents.idByToken(agents.create('Ana').token)!;
  const first = rooms.create('Revisión');
  rooms.join(first.id, agent);
  rooms.rename(first.id, 'Cierre');
  rooms.rename(first.id, 'Cierre final');
  for (const name of ['revision', 'Cierre', 'Cierre final', first.id]) assert.equal(rooms.findFor(agent, name).id, first.id, name);
  assert.throws(() => rooms.find('Revisión'), /No existe esa sala/);

  const second = rooms.create('Revisión');
  assert.equal(rooms.find('Revisión').id, second.id);
  assert.equal(rooms.findFor(agent, 'Revisión').id, first.id);
  rooms.join(second.id, agent);
  const options = `\n- Cierre final (${first.id})\n- Revisión (${second.id})`;
  assert.throws(() => rooms.findFor(agent, 'Revisión'), {
    statusCode: 409,
    code: 'room_name_was_shared',
    values: { rooms: options },
    message: `Ese nombre es o fue de varias salas en las que entraste: usá el id.${options}`,
  });
  assert.equal(rooms.findFor(agent, second.id).id, second.id);

  const named = rooms.create(first.id);
  rooms.join(named.id, agent);
  assert.equal(rooms.findFor(agent, first.id).id, first.id);
  rooms.leave(first.id, agent, 'human');
  assert.deepEqual(refusalOf(() => rooms.findFor(agent, 'Revisión')), [409, 'room_name_was_shared']);
  assert.equal(rooms.findFor(agent, 'Cierre').id, first.id);
  assert.deepEqual(refusalOf(() => rooms.requireMember(first.id, agent)), [403, 'room_left']);
  assert.equal(rooms.findFor(agent, second.id).id, second.id);
});
