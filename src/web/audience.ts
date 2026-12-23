import { ADAPTERS } from '../shared/adapters.ts';
import { displayFormats } from '../shared/formats.ts';
import type { Participant, Room } from '../shared/types.ts';

interface Chip {
  room: Pick<Room, 'rules'>;
  agent: Pick<Participant, 'name' | 'adapter' | 'muted'>;
  mentioned: boolean;
  blind: boolean;
  anyMentioned: boolean;
}

const MAX_NAMED = 2;
const QUIET_MS = 5 * 60_000;

export function describeRecipients(names: string[]): string {
  const shown = names.length > MAX_NAMED + 1 ? [...names.slice(0, MAX_NAMED), `${names.length - MAX_NAMED} más`] : names;
  return `Le das la palabra a ${displayFormats().list(shown)}`;
}

export function describeChip({ room, agent, mentioned, blind, anyMentioned }: Chip): string {
  if (agent.muted) return `${agent.name} está en silencio`;
  if (blind && !Object.hasOwn(ADAPTERS, agent.adapter)) return 'A ciegas responden solo los agentes de la app';
  if (blind && !anyMentioned) return 'A ciegas responden todos los agentes de la app';
  if (!blind && room.rules.responders === 'all') return 'Responden todos por las reglas de la sala';
  return mentioned ? 'Ya le das la palabra. Para quitarla, borrá su @' : `Darle la palabra a ${agent.name}. También podés escribir @${agent.name}`;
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
  const names = displayFormats().list(shown.map(({ name }) => name));
  return shown.length === 1
    ? `${names} no está escuchando. Si no contesta, pedile en su chat que vuelva a leer la sala.`
    : `${names} no están escuchando. Si no contestan, pediles en sus chats que vuelvan a leer la sala.`;
}
