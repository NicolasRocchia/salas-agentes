import type { Ask, Person, RoomEvent, Run } from '../shared/types.ts';
import { SYSTEM_ID } from './db.ts';

export const kindOf = (participant: Person | undefined) =>
  participant?.adapter === 'human' ? 'user' : 'agent';

export const describeRun = (run: Run, repoVersion: number) => ({
  id: run.id,
  command: run.command,
  state: run.state,
  ...(run.exitCode !== null && { exit_code: run.exitCode }),
  requested_by: run.requesterName,
  same_changes_as_now: run.repoVersion === repoVersion,
});

export const describeAsk = ({ seq, text }: Ask) => ({ seq, ask: text });

export function describeEvents(people: Person[], agentId: string, events: RoomEvent[]) {
  const byId = new Map(people.map((person) => [person.id, person]));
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
    ...(event.ask !== null && { ask: event.ask }),
    ...(event.attachments.length > 0 && { attachments: event.attachments }),
    ...(event.mentions.length > 0 && {
      mentions: event.mentions.map((id) => byId.get(id)?.name ?? id),
      mentions_you: event.mentions.includes(agentId),
    }),
    at: event.createdAt,
  }));
}
