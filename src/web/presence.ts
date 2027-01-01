import { texts } from '../shared/texts/index.ts';
import type { ExternalPresence } from '../shared/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const INACTIVE_MS = 15 * MINUTE;

type Units = Record<'minutes' | 'hours' | 'days', (values: { count: number }) => string>;

function inUnits(ms: number, { minutes, hours, days }: Units): string {
  if (ms < HOUR) return minutes({ count: Math.floor(ms / MINUTE) });
  if (ms < DAY) return hours({ count: Math.floor(ms / HOUR) });
  return days({ count: Math.floor(ms / DAY) });
}

export function describeAgo(ms: number): string {
  const { ago } = texts().agents;
  return ms < MINUTE ? ago.underMinute : inUnits(ms, ago);
}

// Nulo si no llamó ni una vez desde que se abrió Salas: la actividad vive en memoria.
export function describeSilence({ lastContactAt }: ExternalPresence, now: number): string | null {
  return lastContactAt === null ? null : inUnits(now - Date.parse(lastContactAt), texts().agents.span);
}

export const isInactive = ({ waiting, lastContactAt }: ExternalPresence, now: number): boolean =>
  !waiting && (lastContactAt === null || now - Date.parse(lastContactAt) >= INACTIVE_MS);

export function describePresence(presence: ExternalPresence, now: number): string {
  const { state } = texts().agents;
  if (presence.waiting) return state.listening;
  if (!isInactive(presence, now)) return state.activeAgo({ ago: describeAgo(now - Date.parse(presence.lastContactAt!)) });
  const span = describeSilence(presence, now);
  return span === null ? state.missingSinceOpening : state.missingFor({ span });
}
