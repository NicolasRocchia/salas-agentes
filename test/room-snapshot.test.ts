import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeRoomSnapshot } from '../src/web/roomSnapshot.ts';
import type { Room } from '../src/shared/types.ts';
import { onEnd, openRooms, tempDir } from './helpers.ts';

test('la foto HTTP atrasada no borra las novedades recibidas por el socket', (t) => {
  const { db, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const old = rooms.create('Con novedades');
  const unchanged = rooms.create('Sin novedades');
  const createdDuringLoad = rooms.create('Creada durante la carga');
  const snapshot = [{ ...old, lastMessageSeq: 100, lastMentionSeq: 90 }, unchanged];
  const live = new Map<string, Room>();
  live.set(old.id, { ...old, lastMessageSeq: 101, lastMentionSeq: 101, paused: false });
  live.set(old.id, { ...old, lastMessageSeq: 102, lastMentionSeq: 101, paused: true });
  live.set(createdDuringLoad.id, createdDuringLoad);

  const merged = mergeRoomSnapshot(snapshot, live);
  const current = merged.find(({ id }) => id === old.id)!;
  assert.equal(current.lastMessageSeq, 102);
  assert.equal(current.lastMentionSeq, 101);
  assert.equal(current.paused, true);
  assert.deepEqual(merged.find(({ id }) => id === unchanged.id), unchanged);
  assert.deepEqual(merged.find(({ id }) => id === createdDuringLoad.id), createdDuringLoad);
  assert.equal(merged.length, 3);
  assert.equal(snapshot[0]!.lastMessageSeq, 100);

  // En una conexión posterior sin novedades, se usa la foto nueva normalmente.
  const reconnected = [{ ...old, lastMessageSeq: 110, lastMentionSeq: 109 }];
  assert.deepEqual(mergeRoomSnapshot(reconnected, new Map()), reconnected);
});
