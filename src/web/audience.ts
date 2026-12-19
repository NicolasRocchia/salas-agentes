import { ADAPTERS } from '../shared/adapters.ts';
import type { Participant, Room } from '../shared/types.ts';

interface Chip {
  room: Pick<Room, 'rules'>;
  agent: Pick<Participant, 'name' | 'adapter' | 'muted'>;
  mentioned: boolean;
  blind: boolean;
  anyMentioned: boolean;
}

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });
const MAX_NAMED = 2;

export function describeRecipients(names: string[]): string {
  const shown = names.length > MAX_NAMED + 1 ? [...names.slice(0, MAX_NAMED), `${names.length - MAX_NAMED} más`] : names;
  return `Le das la palabra a ${listFormat.format(shown)}`;
}

export function describeChip({ room, agent, mentioned, blind, anyMentioned }: Chip): string {
  if (agent.muted) return `${agent.name} está en silencio`;
  if (blind && !Object.hasOwn(ADAPTERS, agent.adapter)) return 'A ciegas responden solo los agentes de la app';
  if (blind && !anyMentioned) return 'A ciegas responden todos los agentes de la app';
  if (!blind && room.rules.responders === 'all') return 'Responden todos por las reglas de la sala';
  return mentioned ? 'Ya le das la palabra. Para quitarla, borrá su @' : `Darle la palabra a ${agent.name}. También podés escribir @${agent.name}`;
}
