import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { newMentions, recipientsOf } from '../src/shared/recipients.ts';
import { onEnd, openRooms, tempDir } from './helpers.ts';

function setUp(t: TestContext) {
  const { db, agents, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const room = rooms.create('Pruebas');
  const enter = (name: string) => {
    const id = agents.idByToken(agents.create(name).token)!;
    rooms.join(room.id, id);
    return id;
  };
  return { rooms, room, enter };
}

test('la vista de destinatarios sigue las reglas del servidor', (t) => {
  const { rooms, room, enter } = setUp(t);
  const [ana, beto] = [enter('Ana'), enter('Beto')];
  const to = (body: string, blind = false) => recipientsOf(rooms.find(room.id), body, blind);
  rooms.setRules(room.id, { responders: 'all' });
  assert.deepEqual(to('hola'), [ana, beto]);
  assert.deepEqual(to('hola @Nico'), [ana, beto]);
  assert.deepEqual(to('hola @beto'), [ana, beto]);
  assert.deepEqual(to('hola', true), []);
  rooms.setMuted(room.id, beto, true);
  assert.deepEqual(to('hola @Beto'), [ana]);
  rooms.setRules(room.id, { responders: 'mentioned' });
  assert.deepEqual(to('hola'), []);
});

test('los botones no repiten una mención que ya está en el texto', () => {
  assert.deepEqual(newMentions('hola', ['@Probador']), ['@Probador']);
  assert.deepEqual(newMentions('hola @Probador', ['@Probador']), []);
  assert.deepEqual(newMentions('hola @probador', ['@Probador']), [], 'sin distinguir mayúsculas');
  assert.deepEqual(newMentions('@Ana', ['@Ana, retomá mi último mensaje.', '@Beto']), ['@Beto']);
  assert.deepEqual(newMentions('', ['@Beto', '@Beto, retomá mi último mensaje.']), ['@Beto'], 'tampoco entre sí');
  assert.deepEqual(newMentions('escribile a @Anabel', ['@Ana']), ['@Ana'], 'un nombre que empieza igual no cuenta');
});

test('una sala nueva convoca a todos cuando no se menciona a nadie', (t) => {
  const { rooms, room, enter } = setUp(t);
  const ana = enter('Ana');
  const { event } = rooms.postMessage({ roomId: room.id, author: 'human', body: 'hola' });
  assert.deepEqual(event.called, [ana]);
});
