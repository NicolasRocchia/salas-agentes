import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COLORS, roomColors } from '../src/server/colors.ts';
import { onEnd, openRooms, tempDir } from './helpers.ts';

const agent = (id: string, color: string | null, present = 1) => ({ id, adapter: 'codex', color, present });

test('cada uno lleva su color preferido, salvo que sea de alguien que entró antes', () => {
  const person = { id: 'human', adapter: 'human', color: '#e6e8eb', present: 1 };
  const colors = roomColors([person, agent('ana', COLORS[2]!), agent('beto', COLORS[2]!), agent('caro', COLORS[1]!), agent('dani', null)]);
  assert.deepEqual(colors, { human: '#e6e8eb', ana: COLORS[2], beto: COLORS[0], caro: COLORS[1], dani: COLORS[3] });
});

test('el verde y el amarillo de antes pasan siempre al mismo reemplazo', () => {
  assert.deepEqual(Object.values(roomColors([agent('ana', '#e6d36a'), agent('beto', '#5fd0ae')])), ['#79d9f0', '#b9e48a']);
  assert.ok(!COLORS.includes('#e6d36a') && !COLORS.includes('#5fd0ae'));
});

test('con los ocho usados toma el de alguien que salió, y recién con ocho presentes repite', () => {
  const eight = COLORS.map((color, index) => agent(`agente${index}`, color, index === 4 ? 0 : 1));
  const ninth = agent('noveno', COLORS[1]!);
  assert.equal(roomColors([...eight, ninth]).noveno, COLORS[4]);
  assert.equal(roomColors([...eight.map((each) => ({ ...each, present: 1 })), ninth]).noveno, COLORS[1]);
});

test('hasta ocho presentes no se repite ninguno, y alguien nuevo no le cambia el color a nadie', () => {
  let seed = 7;
  const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
  const preferences = [...COLORS, '#5fd0ae', '#e6d36a', null];
  for (let round = 0; round < 400; round++) {
    const entrants = Array.from({ length: 1 + random(20) }, (_, index) => agent(`a${index}`, preferences[random(preferences.length)]!, random(3) && 1));
    const colors = roomColors(entrants);
    const present = entrants.filter((each) => each.present).map(({ id }) => colors[id]);
    assert.equal(new Set(present).size, Math.min(present.length, COLORS.length), JSON.stringify(entrants));
    const { nuevo, ...before } = roomColors([...entrants, agent('nuevo', null)]);
    assert.deepEqual(before, colors);
  }
});

test('la sala manda también el color de quien salió, y no toca el guardado', (t) => {
  const { db, agents, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const [one, other] = [rooms.create('Una').id, rooms.create('Otra').id];
  const [ana, beto] = ['Ana', 'Beto'].map((name) => agents.ensureManaged(name, 'codex', null));
  db.prepare('UPDATE agents SET color = ? WHERE id <> ?').run(COLORS[3]!, 'human');
  rooms.join(one, ana!);
  rooms.join(one, beto!);
  rooms.join(other, beto!);
  const shown = (roomId: string) => rooms.find(roomId).participants.map(({ name, color }) => `${name} ${color}`).slice(1);
  assert.deepEqual(shown(one), [`Ana ${COLORS[3]}`, `Beto ${COLORS[0]}`]);
  assert.deepEqual(shown(other), [`Beto ${COLORS[3]}`]);
  rooms.leave(one, ana!, 'human');
  assert.deepEqual(shown(one), [`Beto ${COLORS[0]}`]);
  assert.deepEqual(rooms.find(one).colors, { human: '#e6e8eb', [ana!]: COLORS[3], [beto!]: COLORS[0] });
  assert.deepEqual(db.prepare('SELECT DISTINCT color FROM agents WHERE id = ? OR id = ?').all(ana!, beto!).map(({ color }) => color), [COLORS[3]]);
});
