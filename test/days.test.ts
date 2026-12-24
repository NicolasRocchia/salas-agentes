import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage } from '../src/shared/texts/index.ts';
import type { EventType, RoomEvent } from '../src/shared/types.ts';
import { dayOf, daysOf, describeDay, describeMoment } from '../src/web/days.ts';
import { groupPasses } from '../src/web/notices.ts';

const at = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime();
const today = dayOf(at(2026, 12, 19));

function eventsAt(...moments: [EventType, number, string?][]): RoomEvent[] {
  return moments.map(([type, moment, body = 'Hola'], index) => ({
    seq: index + 1, type, body, author: 'ana', authorName: 'Ana', createdAt: new Date(moment).toISOString(),
    repoFiles: [], repoChanged: [], document: null, readsRepo: false, metasala: null, direct: false, raise: null,
  }) as unknown as RoomEvent);
}

test('el día se dice como lo diría una persona', () => {
  assert.equal(describeDay(dayOf(at(2026, 12, 19, 0)), today), 'Hoy');
  assert.equal(describeDay(dayOf(at(2026, 12, 18, 23, 59)), today), 'Ayer');
  assert.equal(describeDay(dayOf(at(2026, 12, 15)), today), 'Martes 15 de diciembre');
  assert.equal(describeDay(dayOf(at(2025, 12, 31)), today), 'Miércoles 31 de diciembre de 2025');
  assert.equal(describeDay(dayOf(at(2025, 12, 31)), dayOf(at(2026, 1, 1))), 'Ayer');
});

test('un pedido de otro día dice cuál', () => {
  assert.equal(describeMoment(at(2026, 12, 19, 9, 5), today), '09:05');
  assert.equal(describeMoment(at(2026, 12, 19, 0, 5), today), '00:05');
  assert.match(describeMoment(at(2026, 12, 18, 23, 5), today), /^ayer, 23:05$/);
  assert.match(describeMoment(at(2026, 12, 15, 9, 5), today), /^15\/12, 09:05$/);
  assert.match(describeMoment(at(2025, 12, 15, 9, 5), today), /^15\/12\/2025, 09:05$/);
});

test('el día y el momento de un pedido se dicen también en inglés', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.equal(describeDay(dayOf(at(2026, 12, 19, 0)), today), 'Today');
  assert.equal(describeDay(dayOf(at(2026, 12, 18, 23, 59)), today), 'Yesterday');
  assert.equal(describeDay(dayOf(at(2026, 12, 15)), today), 'Tuesday, December 15');
  assert.equal(describeDay(dayOf(at(2025, 12, 31)), today), 'Wednesday, December 31, 2025');
  assert.equal(describeMoment(at(2026, 12, 19, 9, 5), today), '09:05');
  assert.equal(describeMoment(at(2026, 12, 18, 23, 5), today), 'yesterday, 23:05');
  assert.equal(describeMoment(at(2026, 12, 15, 9, 5), today), '15/12, 09:05');
});

test('cada día empieza en lo primero que se ve, sin contar lo que el chat no muestra', () => {
  const events = eventsAt(
    ['message', at(2026, 12, 17)],
    ['turn_start', at(2026, 12, 18, 0, 1), ''],
    ['ask_done', at(2026, 12, 18, 0, 2)],
    ['message', at(2026, 12, 18, 9)],
    ['message', at(2026, 12, 18, 23, 59)],
    ['message', at(2026, 12, 19, 0, 0)],
  );
  assert.deepEqual([...daysOf(events, groupPasses(events))], [
    [1, dayOf(at(2026, 12, 17))],
    [4, dayOf(at(2026, 12, 18))],
    [6, today],
  ]);
});
