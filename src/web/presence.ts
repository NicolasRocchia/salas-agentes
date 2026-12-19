import { ADAPTERS } from '../shared/adapters.ts';
import type { ExternalPresence, Participant } from '../shared/types.ts';

const QUIET_MS = 5 * 60_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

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

const isQuiet = ({ adapter, presence }: Participant, now: number): boolean =>
  !Object.hasOwn(ADAPTERS, adapter) &&
  presence !== undefined &&
  !presence.waiting &&
  (presence.lastContactAt === null || now - Date.parse(presence.lastContactAt) > QUIET_MS);

// Si responden todos, uno que no escucha no frena nada: se avisa solo si lo nombraron o si no queda nadie más.
export function describeQuiet(participants: Participant[], recipients: string[], mentioned: string[], now: number): string | null {
  const agents = participants.filter(({ adapter }) => adapter !== 'human');
  const called = agents.filter(({ id }) => recipients.includes(id));
  if (agents.length > 0 && called.length === 0) {
    if (agents.some(({ muted }) => !muted)) return 'Así no responde nadie. Tocá un nombre para darle la palabra.';
    return `Así no responde nadie: ${agents.length === 1 ? `${agents[0]!.name} está` : 'los agentes están'} en silencio.`;
  }
  const quiet = called.filter((agent) => isQuiet(agent, now));
  const shown = quiet.length === called.length ? quiet : quiet.filter(({ id }) => mentioned.includes(id));
  if (shown.length === 0) return null;
  const names = listFormat.format(shown.map(({ name }) => name));
  return shown.length === 1
    ? `${names} no está escuchando. Si no contesta, pedile en su chat que vuelva a leer la sala.`
    : `${names} no están escuchando. Si no contestan, pediles en sus chats que vuelvan a leer la sala.`;
}
