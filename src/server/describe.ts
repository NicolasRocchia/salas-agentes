import type { Participant, RoomEvent, Run } from '../shared/types.ts';
import { SYSTEM_ID } from './db.ts';

export const kindOf = (participant: Participant | undefined) =>
  participant?.adapter === 'human' ? 'user' : 'agent';

export const describeRun = (run: Run, repoVersion: number) => ({
  id: run.id,
  command: run.command,
  state: run.state,
  ...(run.exitCode !== null && { exit_code: run.exitCode }),
  requested_by: run.requesterName,
  same_changes_as_now: run.repoVersion === repoVersion,
});

export function describeEvents(participants: Participant[], agentId: string, events: RoomEvent[]) {
  const byId = new Map(participants.map((participant) => [participant.id, participant]));
  return events.map((event) => ({
    seq: event.seq,
    type: event.type,
    from: {
      name: event.authorName,
      kind: event.author === SYSTEM_ID ? 'system' : kindOf(byId.get(event.author)),
      ...(event.author === agentId && { you: true }),
    },
    ...(event.blind && { blind: true }),
    ...(event.document && event.document),
    ...(event.body !== null && { [event.document ? 'reason' : 'body']: event.body }),
    ...(event.mentions.length > 0 && {
      mentions: event.mentions.map((id) => byId.get(id)?.name ?? id),
      mentions_you: event.mentions.includes(agentId),
    }),
    at: event.createdAt,
  }));
}
