import { ADAPTERS } from '../shared/adapters.ts';
import { texts } from '../shared/texts/index.ts';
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
  const { callingNames, moreNames } = texts().composer;
  const shown = names.length > MAX_NAMED + 1 ? [...names.slice(0, MAX_NAMED), moreNames({ count: names.length - MAX_NAMED })] : names;
  return callingNames({ count: names.length, names: shown });
}

export function describeChip({ room, agent, mentioned, blind, anyMentioned }: Chip): string {
  const t = texts().composer;
  if (agent.muted) return t.chipMuted({ name: agent.name });
  if (blind && !Object.hasOwn(ADAPTERS, agent.adapter)) return t.chipBlindAppOnly;
  if (blind && !anyMentioned) return t.chipBlindAll;
  const called = { name: agent.name, mention: `@${agent.name}` };
  if (!blind && room.rules.responders === 'all') {
    if (!anyMentioned) return t.chipAll(called);
    if (mentioned) return t.chipNamed;
  }
  return mentioned ? t.chipCalling : t.chipCall(called);
}

const isQuiet = ({ adapter, presence }: Participant, now: number): boolean =>
  !Object.hasOwn(ADAPTERS, adapter) &&
  presence !== undefined &&
  !presence.waiting &&
  (presence.lastContactAt === null || now - Date.parse(presence.lastContactAt) > QUIET_MS);

// Si responden todos, uno que no escucha no frena nada: se avisa solo si lo nombraron o si no queda nadie más.
export function describeQuiet(participants: Participant[], recipients: string[], mentioned: string[], now: number): string | null {
  const t = texts().composer;
  const agents = participants.filter(({ adapter }) => adapter !== 'human');
  const called = agents.filter(({ id }) => recipients.includes(id));
  if (agents.length > 0 && called.length === 0) {
    if (agents.some(({ muted }) => !muted)) return t.nobody;
    return agents.length === 1 ? t.nobodyOneMuted({ name: agents[0]!.name }) : t.nobodyAllMuted;
  }
  const quiet = called.filter((agent) => isQuiet(agent, now));
  const shown = quiet.length === called.length ? quiet : quiet.filter(({ id }) => mentioned.includes(id));
  if (shown.length === 0) return null;
  return t.notListening({ count: shown.length, names: shown.map(({ name }) => name) });
}
