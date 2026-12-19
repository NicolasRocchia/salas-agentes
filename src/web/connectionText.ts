import { ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import type { Connection, ProgramConnection } from '../shared/connections.ts';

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

export function describeConnection(adapter: AdapterId, connection: ProgramConnection | null, { name }: Target, justDone?: 'connect' | 'update'): string {
  const { label } = ADAPTERS[adapter];
  switch (connection?.state) {
    case undefined:
      return 'Comprobando…';
    case 'missing-program':
      return `Falta instalar ${label} en esta PC.`;
    case 'absent':
      return `Falta conectar ${label} a Salas. Se hace una sola vez.`;
    case 'same':
      if (justDone === 'connect') return `✓ ${label} quedó conectado. Pegá la invitación en tu chat. Si todavía no ve a Salas, abrí uno nuevo y pegala ahí.`;
      if (justDone === 'update') return `✓ ${label} quedó actualizado. Elegilo en «¿Dónde la vas a pegar?» y pegá la invitación en un chat nuevo.`;
      return `✓ ${label} está configurado para usar Salas.`;
    case 'outdated':
      return `✓ ${label} está configurado para usar Salas, pero la conexión se puede mejorar.`;
    case 'different':
      return `${label} ya tiene una conexión llamada "${name}", pero es distinta.`;
    case 'unreadable':
      return `No pude revisar la configuración de ${label}.`;
  }
}

type Conflict = Extract<Connection, { state: 'different' }>;

const listFormat = new Intl.ListFormat('es', { type: 'conjunction' });

export function describeDifference({ difference, address, fields, unknownFields }: Conflict): string[] {
  const lines: string[] = [];
  if (difference === 'server') lines.push(`Servidor: ${address}`);
  if (difference === 'address') lines.push(`Servidor: ${address}`, 'Apunta al mismo servidor, pero la dirección completa es distinta.');
  if (difference === 'fields') lines.push(`Servidor: ${address}`, 'La dirección es la misma, pero tiene otros datos.');
  if (difference === 'no_address') lines.push('No usa una dirección: abre un programa.');
  if (difference === 'unknown') lines.push('No pude reconocer a dónde apunta.');
  const others = `${unknownFields} ${unknownFields === 1 ? 'campo' : 'campos'} que Salas no conoce`;
  if (fields.length > 0) lines.push(`También tiene: ${listFormat.format(unknownFields > 0 ? [...fields, others] : fields)}.`);
  else if (unknownFields > 0) lines.push(`Tiene ${others}.`);
  return lines;
}

// La invitación completa sirve en cualquier programa; la corta, solo donde la conexión ya está.
export const canShorten = (connection: ProgramConnection | null | undefined) =>
  connection?.state === 'same' || connection?.state === 'outdated';

export const canWaitLonger = (adapter: AdapterId, connection: ProgramConnection | null | undefined) =>
  adapter === 'claude-code' && connection?.state === 'same';
