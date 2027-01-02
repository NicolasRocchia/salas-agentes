import { texts } from '../shared/texts/index.ts';
import type { Room, Run } from '../shared/types.ts';
import type { Unread } from './unread.ts';
import { rowSummary, yourTurnOf, type OpenAsk, type YourTurn } from './yourTurn.ts';

export type GlyphKind = 'turn' | 'running' | 'paused' | 'limit' | 'stopped' | 'unread';

type Listed = Pick<Room, 'id' | 'turn' | 'paused' | 'status'> & Parameters<typeof rowSummary>[0];

// Una sola marca por sala, por lo que más importa: primero lo que te espera, al final lo que solo es novedad.
export function glyphOf(room: Omit<Listed, 'id'>, unread: Unread | null): GlyphKind | null {
  if (rowSummary(room) !== null) return 'turn';
  if (room.turn || room.run?.state === 'running') return 'running';
  if (room.paused) return 'paused';
  if (room.status === 'limit') return 'limit';
  if (room.status === 'stopped') return 'stopped';
  return unread ? 'unread' : null;
}

export const waitingRooms = <T extends Listed>(rooms: T[]): T[] => rooms.filter((room) => rowSummary(room) !== null);

export type InboxItem = { key: string; room: Room } & (
  | { kind: 'run'; run: Run }
  | { kind: 'ask' | 'raise'; ask: OpenAsk }
  | { kind: 'files'; pending: YourTurn }
);

const KINDS: InboxItem['kind'][] = ['run', 'ask', 'raise', 'files'];

// Primero lo que frena a un agente, y dentro de cada tipo, en el orden de la lista de salas.
export function inboxItems(rooms: Room[], now?: number): InboxItem[] {
  const items = rooms.flatMap((room): InboxItem[] => {
    const pending = yourTurnOf(room, now);
    const { run, asks, raises, files } = pending;
    return [
      ...(run ? [{ key: `${room.id}/${run.id}`, room, kind: 'run' as const, run }] : []),
      ...asks.map((ask) => ({ key: `${room.id}/${ask.seq}`, room, kind: 'ask' as const, ask })),
      ...raises.map((ask) => ({ key: `${room.id}/${ask.seq}`, room, kind: 'raise' as const, ask })),
      ...(files > 0 ? [{ key: `${room.id}/files`, room, kind: 'files' as const, pending }] : []),
    ];
  });
  return KINDS.flatMap((kind) => items.filter((item) => item.kind === kind));
}

// Lo que llega va al final: lo que ya estaba a la vista no se corre.
export const arrange = (before: string[], items: InboxItem[]): InboxItem[] => [
  ...before.flatMap((key) => items.find((item) => item.key === key) ?? []),
  ...items.filter(({ key }) => !before.includes(key)),
];

// Si la que estaba abierta se resolvió, sigue la próxima que quede, y después de la última, la primera.
export function nextPicked(before: string[], now: string[], picked: string | null): string | null {
  if (picked !== null && now.includes(picked)) return picked;
  const after = picked === null ? [] : before.slice(before.indexOf(picked) + 1);
  return after.find((key) => now.includes(key)) ?? now[0] ?? null;
}

export const describeInbox = (count: number): string => texts().rooms.inbox({ count });
