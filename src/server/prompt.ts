import type { Ask, Room, Run } from '../shared/types.ts';
import { forAgents } from './agentText.ts';
import { SHELL_NAME } from './command.ts';
import type { Changes } from './changes.ts';
import { describeAsk, describeEvents, describeRun, kindOf } from './describe.ts';
import { sentences } from './recordText.ts';
import type { Turn, TurnContext } from './rooms.ts';

const told = () => forAgents().turn;

export const turnSystem = (): string => told().system;

function describeTable({ spokesperson, participants }: Room, agentId: string): string {
  const { table, tableSpokesperson, tableNotYours, tableSpokespersonIs, tableNoSpokesperson } = told();
  if (spokesperson === agentId) return sentences(table, tableSpokesperson);
  const name = participants.find(({ id }) => id === spokesperson)?.name;
  return sentences(table, tableNotYours, name ? tableSpokespersonIs({ name }) : tableNoSpokesperson);
}

const describeRound = ({ roundMessages, rules }: Room) =>
  rules.unlimited
    ? told().roundUncapped({ messages: roundMessages })
    : told().roundCapped({ messages: roundMessages, max: rules.maxAgentMessagesPerRound });

type ChangesSummary = ReturnType<Changes['summary']>;

function describeEditing({ editor, participants }: Room, agentId: string): string {
  const { someoneEdits, nobodyEdits, youEdit } = told().editing;
  if (editor === agentId) return youEdit({ shell: SHELL_NAME });
  const name = participants.find(({ id }) => id === editor)?.name;
  return name ? someoneEdits({ name }) : nobodyEdits;
}

function describeRepo(room: Room, agentId: string, changes: ChangesSummary, runs: Run[]): string {
  const t = told().repo;
  const { repo, repoVersion } = room;
  if (!repo) return t.none;
  return [
    t.reading({ repo: JSON.stringify(repo) }),
    describeEditing(room, agentId),
    (room.editor || changes.files.length > 0) && t.changes({ changes: JSON.stringify(changes) }),
    room.proposal && t.proposal({ name: room.proposal.by, message: JSON.stringify(room.proposal.message) }),
    runs.length > 0 && t.runs({ runs: JSON.stringify(runs.map((run) => describeRun(run, repoVersion))) }),
  ]
    .filter(Boolean)
    .join('\n');
}

function describeRoles({ participants }: Room, agentId: string): string {
  const t = told().roles;
  const own = participants.find(({ id }) => id === agentId)?.role;
  const others = participants.flatMap(({ id, name, role }) => (role && id !== agentId ? [[name, role]] : []));
  return [own ? t.own({ role: JSON.stringify(own) }) : t.none, others.length > 0 && t.others({ roles: JSON.stringify(Object.fromEntries(others)) })]
    .filter(Boolean)
    .join('\n');
}

interface DocumentSummary {
  sections: string[];
  more: number;
}

export function buildPrompt(
  room: Room,
  turn: Turn,
  context: TurnContext,
  continuing: boolean,
  document: DocumentSummary,
  changes: ChangesSummary,
  runs: Run[],
  ask: Ask | null,
): string {
  const t = told();
  const { you, someone, someoneMuted, kinds } = t.participants;
  const participants = room.participants.map((participant) => {
    const { name } = participant;
    if (participant.id === turn.agentId) return you({ name });
    const kind = kinds[kindOf(participant)];
    return participant.muted ? someoneMuted({ name, kind }) : someone({ name, kind });
  });
  const events = describeEvents(context.people, turn.agentId, context.events);
  return [
    t.room({ room: JSON.stringify(room.name), participants: participants.join(', ') }),
    describeRoles(room, turn.agentId),
    !turn.blind && `${describeRound(room)}\n${t.controls}`,
    describeRepo(room, turn.agentId, changes, runs),
    t.document({ sections: JSON.stringify(document) }),
    context.omittedSince !== null && t.omitted({ since: context.omittedSince }),
    context.people.some(({ guest }) => guest) && t.guests,
    room.participants.some(({ convenes }) => convenes) && describeTable(room, turn.agentId),
    turn.blind && t.blindRound,
    !turn.blind && context.events.some(({ blind }) => blind) && t.blindSeen,
    ask && t.openAsk({ ask: JSON.stringify(describeAsk(ask)) }),
    context.events.some(({ attachments }) => attachments.length > 0) && t.attachments,
    continuing ? t.sinceLast : t.soFar,
    ...events.map((event) => JSON.stringify(event)),
  ]
    .filter(Boolean)
    .join('\n');
}
