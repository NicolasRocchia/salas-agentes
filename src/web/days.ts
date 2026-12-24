import { displayFormats } from '../shared/formats.ts';
import { texts } from '../shared/texts/index.ts';
import type { RoomEvent } from '../shared/types.ts';
import { isShown } from './notices.ts';

const dayBefore = (day: number, count: number): number => {
  const date = new Date(day);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - count).getTime();
};

const sameYear = (day: number, other: number): boolean => new Date(day).getFullYear() === new Date(other).getFullYear();

export const dayOf = (moment: number): number => dayBefore(moment, 0);

export function describeDay(day: number, today: number): string {
  const t = texts().days;
  if (day === today) return t.today;
  if (day === dayBefore(today, 1)) return t.yesterday;
  const formats = displayFormats();
  const text = sameYear(day, today) ? formats.day(day) : formats.dayWithYear(day);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function describeMoment(moment: number, today: number): string {
  const formats = displayFormats();
  const time = formats.time(moment);
  const day = dayOf(moment);
  if (day === today) return time;
  if (day === dayBefore(today, 1)) return texts().days.yesterdayAt({ time });
  return `${sameYear(day, today) ? formats.shortDay(day) : formats.shortDayWithYear(day)}, ${time}`;
}

export function daysOf(events: RoomEvent[], notices: Map<number, string | null>, receipts: ReadonlyMap<number, unknown> = new Map()): Map<number, number> {
  const days = new Map<number, number>();
  let last: number | null = null;
  for (const event of events) {
    if (!isShown(event, notices.get(event.seq), receipts.has(event.seq))) continue;
    const day = dayOf(Date.parse(event.createdAt));
    if (day !== last) days.set(event.seq, day);
    last = day;
  }
  return days;
}
