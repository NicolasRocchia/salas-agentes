import { useSyncExternalStore } from 'react';
import { mentionedIds } from '../shared/recipients.ts';
import type { Room } from '../shared/types.ts';
import { closeAsks, postMessage, Refusal } from './api.ts';
import { readReplyDrafts, useStoredReplies, writeReplyDraft } from './draft.ts';
import type { Kept } from './useProblem.ts';

export interface Reply {
  busy: boolean;
  // El envío que quedó sin respuesta: repetirlo conserva el clientId, porque el primero pudo haberse guardado.
  unconfirmed: { body: string; clientId: string } | null;
  // Ya se mandó y solo falta cerrar el pedido.
  sent: boolean;
  problem: Kept;
}

const NOTHING: Reply = { busy: false, unconfirmed: null, sent: false, problem: '' };

// Fuera de la tarjeta: abrir otro pedido o volver a la charla no corta un envío ni olvida que quedó sin confirmar.
const replies = new Map<string, Reply>();
const watchers = new Set<() => void>();
const watch = (notify: () => void) => {
  watchers.add(notify);
  return () => watchers.delete(notify);
};
const keyOf = (roomId: string, seq: number) => `${roomId}/${seq}`;

function change(roomId: string, seq: number, next: Partial<Reply>): void {
  const key = keyOf(roomId, seq);
  replies.set(key, { ...NOTHING, ...replies.get(key), ...next });
  for (const notify of watchers) notify();
}

const forget = (roomId: string, seq: number) => {
  replies.delete(keyOf(roomId, seq));
  for (const notify of watchers) notify();
};

export const useReply = (roomId: string, seq: number) => useSyncExternalStore(watch, () => replies.get(keyOf(roomId, seq)) ?? NOTHING);

const isOnItsWay = (key: string): boolean => {
  const { busy, unconfirmed } = replies.get(key) ?? NOTHING;
  return busy && !unconfirmed;
};

// Lo que quedó escrito para un pedido que se cerró antes de mandarlo.
export function useUnsentReplies(rooms: Room[]): { room: Room; seq: number; text: string }[] {
  useStoredReplies(rooms.map(({ id }) => id));
  useSyncExternalStore(watch, () => [...replies.keys()].filter(isOnItsWay).join());
  return rooms.flatMap((room) =>
    Object.entries(readReplyDrafts(room.id))
      .map(([seq, text]) => ({ room, seq: Number(seq), text }))
      .filter(({ seq, text }) => text.trim() !== '' && !room.asks.some((ask) => ask.seq === seq) && !isOnItsWay(keyOf(room.id, seq))),
  );
}

export const addressed = (participants: Room['participants'], agentId: string, text: string): string => {
  const name = participants.find(({ id }) => id === agentId)?.name;
  return name === undefined || mentionedIds(participants, text).includes(agentId) ? text : `@${name}, ${text}`;
};

async function close(roomId: string, seq: number): Promise<boolean> {
  try {
    await closeAsks(roomId, [seq]);
    forget(roomId, seq);
    return true;
  } catch (error) {
    change(roomId, seq, { busy: false, sent: true, problem: { error } });
    return false;
  }
}

export async function closeReplied(roomId: string, seq: number): Promise<boolean> {
  if (replies.get(keyOf(roomId, seq))?.busy) return false;
  change(roomId, seq, { busy: true, problem: '' });
  return close(roomId, seq);
}

// El mismo candado que al responder: cerrar borra lo escrito, y no puede llevarse un envío en curso.
export async function closeUnanswered(roomId: string, seq: number): Promise<boolean> {
  if (replies.get(keyOf(roomId, seq))?.busy) return false;
  change(roomId, seq, { busy: true, problem: '' });
  try {
    await closeAsks(roomId, [seq]);
    discardReply(roomId, seq);
    return true;
  } catch (error) {
    change(roomId, seq, { busy: false, problem: { error } });
    return false;
  }
}

// Devuelve si el pedido quedó respondido y cerrado.
export async function replyAndClose({ id: roomId, participants }: Pick<Room, 'id' | 'participants'>, ask: { seq: number; agentId: string }, draft: string): Promise<boolean> {
  const { seq, agentId } = ask;
  const now = replies.get(keyOf(roomId, seq)) ?? NOTHING;
  const text = draft.trim();
  if (now.busy || now.sent || (!now.unconfirmed && text === '')) return false;
  const attempt = now.unconfirmed ?? { body: addressed(participants, agentId, text), clientId: crypto.randomUUID() };
  change(roomId, seq, { busy: true, problem: '' });
  try {
    await postMessage(roomId, { ...attempt, blind: false, attachments: [] });
  } catch (error) {
    // Un rechazo habla solo de este envío: si era un reintento, el primero sigue sin confirmar.
    change(roomId, seq, { busy: false, ...(error instanceof Refusal ? { problem: { error } } : { unconfirmed: attempt }) });
    return false;
  }
  writeReplyDraft(roomId, seq, '');
  change(roomId, seq, { unconfirmed: null, sent: true });
  return close(roomId, seq);
}

export function discardReply(roomId: string, seq: number): void {
  writeReplyDraft(roomId, seq, '');
  forget(roomId, seq);
}
