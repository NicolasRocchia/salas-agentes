import type { Room, RoomEvent } from '../shared/types.ts';

export type Unread = 'mention' | 'new';

export const UNREAD_LABEL: Record<Unread, string> = { mention: 'Te escribieron', new: 'Nuevo' };

export function unreadOf({ lastMessageSeq, lastMentionSeq }: Pick<Room, 'lastMessageSeq' | 'lastMentionSeq'>, read: number | undefined): Unread | null {
  if (read === undefined) return null;
  if (lastMentionSeq > read) return 'mention';
  return lastMessageSeq > read ? 'new' : null;
}

export const fromAgent = ({ type, author }: Pick<RoomEvent, 'type' | 'author'>) => type === 'message' && author !== 'human';

export function lastShownSeq(events: RoomEvent[] | undefined): number | null {
  return events?.findLast(fromAgent)?.seq ?? null;
}

export function firstNewSeq(events: RoomEvent[], read: number | null, answeredUpTo: number): number | null {
  if (read === null) return null;
  const first = events.find((event) => fromAgent(event) && event.seq > read)?.seq ?? null;
  return first === null || answeredUpTo > first ? null : first;
}

export function isForYou(event: Pick<RoomEvent, 'type' | 'author' | 'seq' | 'mentions'>, answeredUpTo: number): boolean {
  return fromAgent(event) && event.seq > answeredUpTo && event.mentions.includes('human');
}
