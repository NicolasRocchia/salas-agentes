import { ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import { nameKey } from '../shared/names.ts';
import type { Participant, Room } from '../shared/types.ts';

export const sameName = (one: string, other: string) => nameKey(one) === nameKey(other);

export interface Names {
  room: Pick<Room, 'participants'>;
  elsewhere: Pick<Participant, 'name' | 'adapter'>[];
  rejected: string[];
}

export const isTaken = ({ room, elsewhere, rejected }: Names, adapter: AdapterId, name: string) =>
  room.participants.some((participant) => sameName(participant.name, name)) ||
  elsewhere.some((participant) => sameName(participant.name, name) && participant.adapter !== adapter) ||
  rejected.some((refused) => sameName(refused, name));

export function freeName(names: Names, adapter: AdapterId): string {
  const { agentName } = ADAPTERS[adapter];
  if (!isTaken(names, adapter, agentName)) return agentName;
  for (let number = 2; ; number++) {
    const candidate = `${agentName}-${number}`;
    if (!isTaken(names, adapter, candidate)) return candidate;
  }
}
