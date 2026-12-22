import type { RoomEvent } from '../shared/types.ts';
import { isShown } from './notices.ts';

const dayFormat = new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
const dayWithYearFormat = new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortDayFormat = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'numeric' });
const shortDayWithYearFormat = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'numeric', year: 'numeric' });
export const timeFormat = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const dateTimeFormat = new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' });

const dayBefore = (day: number, count: number): number => {
  const date = new Date(day);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - count).getTime();
};

const sameYear = (day: number, other: number): boolean => new Date(day).getFullYear() === new Date(other).getFullYear();

export const dayOf = (moment: number): number => dayBefore(moment, 0);

export function describeDay(day: number, today: number): string {
  if (day === today) return 'Hoy';
  if (day === dayBefore(today, 1)) return 'Ayer';
  const text = (sameYear(day, today) ? dayFormat : dayWithYearFormat).format(day).replace(',', '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function describeMoment(moment: number, today: number): string {
  const time = timeFormat.format(moment);
  const day = dayOf(moment);
  if (day === today) return time;
  if (day === dayBefore(today, 1)) return `ayer, ${time}`;
  return `${(sameYear(day, today) ? shortDayFormat : shortDayWithYearFormat).format(day)}, ${time}`;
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
