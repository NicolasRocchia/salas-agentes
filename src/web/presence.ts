import type { ExternalPresence } from '../shared/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function describeAgo(ms: number): string {
  if (ms < MINUTE) return 'hace menos de 1 min';
  if (ms < HOUR) return `hace ${Math.floor(ms / MINUTE)} min`;
  if (ms < DAY) return `hace ${Math.floor(ms / HOUR)} h`;
  const days = Math.floor(ms / DAY);
  return days === 1 ? 'hace 1 día' : `hace ${days} días`;
}

export function describePresence({ waiting, lastContactAt }: ExternalPresence, now: number): string {
  if (waiting) return 'Escuchando';
  if (lastContactAt === null) return 'Sin escuchar, sin actividad registrada';
  return `Sin escuchar, última actividad ${describeAgo(now - Date.parse(lastContactAt))}`;
}
