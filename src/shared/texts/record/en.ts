import type { Shape } from '../write.ts';
import type { record as original } from './es.ts';

export const record: Shape<typeof original> = {
  turn: {
    muted: { one: "{names} is muted: it won't answer.", other: "{names} are muted: they won't answer." },
    passed: '{name} passed: nothing to add.',
    unanswered: '{name} ended its turn without answering.',
    skipped: "You skipped {name}'s turn.",
    repo: "{name}'s turn was cut short because access to the repo changed. Mention the agent again and it continues.",
    closing: "{name}'s turn was interrupted because the app closed.",
    inactive: "{name}'s turn was cut short after {limit} with no sign of activity. Mention the agent again and it picks up the conversation.",
    failed: "{name} couldn't answer.",
    kept: 'The edits already made in this turn were saved.',
    internal: "{name}'s turn couldn't be completed because of an internal error.",
  },
  commit: {
    requested: '{name} proposed committing the changes with this message:\n\n{message}',
  },
};
