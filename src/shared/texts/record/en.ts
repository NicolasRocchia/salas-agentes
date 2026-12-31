import type { Shape } from '../write.ts';
import type { record as original } from './es.ts';

export const record: Shape<typeof original> = {
  room: {
    renamed: 'The room “{former}” is now called “{name}”.',
    paused: 'Room paused.',
    resumed: 'Room resumed.',
    stopped: 'Room stopped.',
    limit: "The agents reached the round's cap: {max}.",
  },
  rules: {
    everyone: 'Each of your messages gives every agent the floor, one after another, even if you mention one.',
    mentioned: 'Only agents that are mentioned answer.',
    uncapped: 'No cap: the agents can keep going without waiting for you until you pause, stop, or set the cap again.',
    capped: { one: 'The cap is back: the room waits for you after {count} message from the agents.', other: 'The cap is back: the room waits for you after {count} messages from the agents.' },
    tableAnswered: 'With the round full, the agents still answer what comes down from the table.',
    tableWaits: 'With the round full, the agents wait for you to write before they answer what comes down from the table.',
    max: 'The maximum number of messages from the agents before they wait for you went from {former} to {max}.',
    maxForLater: 'The maximum number of messages from the agents before they wait for you went from {former} to {max}, for when you set the cap again.',
    full: 'This round has already reached that number: the next agent waits for you to write.',
    fullAfterBlind: 'This round has already reached that number: once the blind round is over, the next agent waits for you to write.',
    freedPaused: 'When you resume, the room continues.',
    freed: 'The room is no longer waiting for you to write.',
  },
  person: {
    renamed: '{former} is now called {name}.',
  },
  agent: {
    left: '{name} left the room.',
    removed: '{name} was removed from the room.',
    muted: '{name} is now muted.',
    unmuted: '{name} is no longer muted.',
    role: "{name}'s role: {role}",
    noRole: '{name} no longer has a role.',
  },
  ask: {
    closed: { one: 'The request from {names} is done.', other: 'The requests from {names} are done.' },
    withdrawn: '{name} withdrew its request.',
  },
  blind: {
    ended: 'The blind round is over.',
    lost: 'The blind round ended because the app closed.',
    answered: { none: 'No one answered.', other: '{names} answered.' },
    unanswered: { other: 'No answer from {names}.' },
  },
  message: {
    cut: '(The app cut this message short: it was longer than one message can hold.)',
  },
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
    retried: "Retrying {name}'s turn.",
  },
  commit: {
    requested: '{name} proposed committing the changes with this message:\n\n{message}',
  },
  run: {
    requested: '{name} asked to run “{command}”: {reason}',
    rejected: 'You rejected running “{command}”.',
    started: '“{command}” started running.',
    passed: '“{command}” finished without an error in {duration} (exit code 0).',
    failed: '“{command}” finished with an error in {duration} (exit code {code}).',
    timeout: '“{command}” was stopped: it ran for {limit} without finishing.',
    cut: 'You stopped “{command}”.',
    lost: '“{command}” was interrupted because the app closed.',
    broken: "The copy of the repo for running “{command}” couldn't be prepared.",
  },
};
