import { texts } from '../shared/texts/index.ts';
import type { ExternalPresence } from '../shared/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function describeAgo(ms: number): string {
  const { ago } = texts().agents;
  if (ms < MINUTE) return ago.underMinute;
  if (ms < HOUR) return ago.minutes({ count: Math.floor(ms / MINUTE) });
  if (ms < DAY) return ago.hours({ count: Math.floor(ms / HOUR) });
  return ago.days({ count: Math.floor(ms / DAY) });
}

export function describePresence({ waiting, lastContactAt }: ExternalPresence, now: number): string {
  const { state } = texts().agents;
  if (waiting) return state.listening;
  if (lastContactAt === null) return state.awayNoActivity;
  return state.awaySince({ ago: describeAgo(now - Date.parse(lastContactAt)) });
}
