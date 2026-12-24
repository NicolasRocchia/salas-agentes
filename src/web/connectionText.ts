import { ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import type { Connection, ProgramConnection } from '../shared/connections.ts';
import type { Texts } from '../shared/texts/index.ts';

export interface Target {
  name: string;
  url: string;
}

const COMMANDS: Record<AdapterId, { add: (target: Target) => string; remove: (target: Target) => string; get: (target: Target) => string }> = {
  'claude-code': {
    add: ({ name, url }) => `claude mcp add --scope user --transport http ${name} ${url}`,
    remove: ({ name }) => `claude mcp remove --scope user ${name}`,
    get: ({ name }) => `claude mcp get ${name}`,
  },
  codex: {
    add: ({ name, url }) => `codex mcp add ${name} --url ${url}`,
    remove: ({ name }) => `codex mcp remove ${name}`,
    get: ({ name }) => `codex mcp get ${name}`,
  },
};

export const commandFor = (adapter: AdapterId, action: 'add' | 'remove' | 'get', target: Target) => COMMANDS[adapter][action](target);

export function describeConnection(t: Texts, adapter: AdapterId, connection: ProgramConnection | null, { name }: Target, justDone?: 'connect' | 'update'): string {
  const { checking, state } = t.programConnections;
  const program = ADAPTERS[adapter].label;
  switch (connection?.state) {
    case undefined:
      return checking;
    case 'missing-program':
      return state.missingProgram({ program });
    case 'absent':
      return state.absent({ program });
    case 'same':
    case 'outdated':
      if (justDone === 'connect') return state.connected({ program });
      if (justDone === 'update') return state.updated({ program, where: t.connectChat.where });
      return state.configured({ program });
    case 'different':
      return state.different({ program, name });
    case 'unreadable':
      return state.unreadable({ program });
  }
}

type Conflict = Extract<Connection, { state: 'different' }>;

export function describeDifference(t: Texts['programConnections']['difference'], { difference, address, fields, unknownFields }: Conflict): string[] {
  const lines: string[] = [];
  const server = t.server({ address: String(address) });
  if (difference === 'server') lines.push(server);
  if (difference === 'address') lines.push(server, t.address);
  if (difference === 'fields') lines.push(server, t.fields);
  if (difference === 'no_address') lines.push(t.noAddress);
  if (difference === 'unknown') lines.push(t.unknown);
  const listed = unknownFields > 0 ? [...fields, t.unknownFields({ count: unknownFields })] : fields;
  if (fields.length > 0) lines.push(t.alsoHas({ count: listed.length, fields: listed }));
  else if (unknownFields > 0) lines.push(t.onlyUnknown({ count: unknownFields }));
  return lines;
}

// La invitación completa sirve en cualquier programa; la corta, solo donde la conexión ya está.
export const canShorten = (connection: ProgramConnection | null | undefined) =>
  connection?.state === 'same' || connection?.state === 'outdated';

export const canWaitLonger = (adapter: AdapterId, connection: ProgramConnection | null | undefined) =>
  adapter === 'claude-code' && connection?.state === 'same';
