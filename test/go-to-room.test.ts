import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage } from '../src/shared/texts/index.ts';
import type { Room } from '../src/shared/types.ts';
import { describeRoomsFound, roomsToGo } from '../src/web/goToRoom.ts';

const room = (name: string, lastMessageSeq: number, fields: Partial<Room> = {}) =>
  ({
    id: name,
    name,
    asks: [],
    raises: [],
    participants: [],
    pendingChanges: 0,
    editor: null,
    turn: null,
    run: null,
    lastMessageSeq,
    lastMentionSeq: 0,
    ...fields,
  }) as unknown as Room;

const names = (rooms: Room[]) => rooms.map(({ name }) => name);

test('sin escribir nada van primero las que te esperan, después las que tienen novedades y después las más recientes', () => {
  const rooms = [
    room('Vieja', 10),
    room('Actual', 90),
    room('Reciente', 80),
    room('Con novedades', 20),
    room('Te espera', 5, { asks: [{ seq: 4, agentId: 'a', text: 'Revisá', at: '2026-12-20T10:00:00.000Z' }] }),
  ];
  const sorted = roomsToGo(rooms, 'Actual', { 'Con novedades': 'new', Actual: 'mention' }, '');
  assert.deepEqual(names(sorted), ['Te espera', 'Con novedades', 'Reciente', 'Vieja', 'Actual']);
});

test('filtra por nombre sin distinguir mayúsculas ni tildes', () => {
  const rooms = [room('Salas Develompent', 3), room('Diseño de la sesión', 2), room('Otra', 1)];
  assert.deepEqual(names(roomsToGo(rooms, undefined, {}, 'develo')), ['Salas Develompent']);
  assert.deepEqual(names(roomsToGo(rooms, undefined, {}, '  SESION ')), ['Diseño de la sesión']);
  assert.deepEqual(names(roomsToGo(rooms, undefined, {}, 'disenó')), ['Diseño de la sesión']);
  assert.deepEqual(names(roomsToGo(rooms, undefined, {}, 'nada así')), []);
});

test('la sala actual queda al final también al filtrar', () => {
  const rooms = [room('Sala uno', 9), room('Sala dos', 1)];
  assert.deepEqual(names(roomsToGo(rooms, 'Sala uno', {}, 'sala')), ['Sala dos', 'Sala uno']);
});

test('dice cuántas salas encontró', () => {
  assert.equal(describeRoomsFound(0), 'No hay salas con ese nombre');
  assert.equal(describeRoomsFound(1), '1 sala');
  assert.equal(describeRoomsFound(4), '4 salas');
});

test('en inglés también dice cuántas salas encontró', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.equal(describeRoomsFound(0), 'No rooms with that name');
  assert.equal(describeRoomsFound(1), '1 room');
  assert.equal(describeRoomsFound(4), '4 rooms');
});
