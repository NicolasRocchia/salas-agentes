import { isNoReplyNote, passedName } from '../shared/passes.ts';
import type { RoomEvent } from '../shared/types.ts';
import { isShown } from './notices.ts';

export interface Fold {
  start: number;
  firstMessage: number;
  messages: number;
  names: string[];
}

const MIN_MESSAGES = 3;
const NAMED_UP_TO = 3;

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

const isOwn = ({ type, author }: RoomEvent) => type === 'message' && author === 'human';

function keptBySummons(events: RoomEvent[], upTo: number): Set<number> {
  const kept = new Set<number>();
  let summoned = new Set<string>();
  let ends = new Map<string, { first: number; last: number }>();
  const close = () => {
    for (const { first, last } of ends.values()) kept.add(first).add(last);
    ends = new Map();
  };
  for (const event of events) {
    if (event.seq >= upTo) break;
    if (isOwn(event)) {
      close();
      // Ni una pregunta a ciegas ni los mensajes de versiones anteriores guardan a quién convocaron: valen las menciones y quien responde a ciegas.
      summoned = new Set(event.called.length > 0 ? event.called : event.mentions);
    } else if (event.type === 'message') {
      if (event.blind) summoned.add(event.author);
      if (summoned.has(event.author)) ends.set(event.author, { first: ends.get(event.author)?.first ?? event.seq, last: event.seq });
    }
  }
  close();
  return kept;
}

// Un turno cortado o interrumpido también termina en turn_end, y eso se tiene que ver.
const isQuietEnd = ({ type, body }: RoomEvent) =>
  type === 'turn_end' && (body === null || passedName(body) !== null || isNoReplyNote(body));

function goesInside(event: RoomEvent, kept: Set<number>): boolean {
  if (event.blind) return false;
  if (event.type !== 'message') return isQuietEnd(event) || event.document !== null;
  return event.author !== 'human' && event.ask === null && !event.mentions.includes('human') && !kept.has(event.seq);
}

export function foldsOf(events: RoomEvent[], notices: Map<number, string | null>, days: Map<number, number>, upTo: number): Map<number, Fold> {
  const kept = keptBySummons(events, upTo);
  const folds = new Map<number, Fold>();
  let run: RoomEvent[] = [];
  const close = () => {
    const messages = run.filter(({ type }) => type === 'message');
    if (messages.length >= MIN_MESSAGES) {
      const fold: Fold = {
        start: run[0]!.seq,
        firstMessage: messages[0]!.seq,
        messages: messages.length,
        names: [...new Set(messages.map(({ authorName }) => authorName))],
      };
      for (const { seq } of run) folds.set(seq, fold);
    }
    run = [];
  };
  for (const event of events) {
    if (event.seq >= upTo) break;
    if (!isShown(event, notices.get(event.seq))) continue;
    if (days.has(event.seq)) close();
    if (goesInside(event, kept)) run.push(event);
    else close();
  }
  close();
  return folds;
}

export function describeFold({ messages, names }: Fold): string {
  const who = names.length <= NAMED_UP_TO ? listFormat.format(names) : 'agentes';
  return `${messages} mensajes de ${who}`;
}
