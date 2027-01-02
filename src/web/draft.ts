import { useSyncExternalStore } from 'react';
import type { Room } from '../shared/types.ts';
import type { Kept } from './useProblem.ts';

export interface Draft {
  text: string;
  baseContent: string;
  baseVersion: number;
}

export interface CommitDraft {
  text: string;
  // La propuesta que la persona tenía delante cuando empezó a escribir.
  over: string | null;
}

export interface CommitDrafts {
  draft: CommitDraft | null;
  // Lo que había escrito la persona antes de elegir la propuesta del agente.
  replaced: CommitDraft | null;
}

const key = (roomId: string) => `documento:${roomId}`;
const commitKey = (roomId: string) => `commit:${roomId}`;
const raiseKey = (roomId: string) => `mesa:${roomId}`;
const replyKey = (roomId: string) => `respuesta:${roomId}`;
const mesaKey = (roomId: string) => `borrador-mesa:${roomId}`;
export const messageKey = (roomId: string) => `borrador:${roomId}`;

const watchers = new Set<() => void>();
const watch = (notify: () => void) => {
  watchers.add(notify);
  return () => watchers.delete(notify);
};

export const useHasDraft = (roomId: string) => useSyncExternalStore(watch, () => localStorage.getItem(key(roomId)) !== null);

export function readDraft(roomId: string): Draft | null {
  return JSON.parse(localStorage.getItem(key(roomId)) ?? 'null');
}

export function writeDraft(roomId: string, draft: Draft | null): void {
  if (draft && draft.text !== draft.baseContent) localStorage.setItem(key(roomId), JSON.stringify(draft));
  else localStorage.removeItem(key(roomId));
  for (const notify of watchers) notify();
}

export function readCommitDrafts(roomId: string): CommitDrafts {
  const { replaced = null, ...draft } = JSON.parse(localStorage.getItem(commitKey(roomId)) ?? '{}');
  return { draft: draft.text ? draft : null, replaced };
}

export function writeCommitDrafts(roomId: string, { draft, replaced }: CommitDrafts): void {
  const written = draft?.text.trim() ? draft : null;
  if (written || replaced) localStorage.setItem(commitKey(roomId), JSON.stringify({ ...written, replaced }));
  else localStorage.removeItem(commitKey(roomId));
}

type BySeq = Record<string, string>;

const readBySeq = (stored: string): BySeq => JSON.parse(localStorage.getItem(stored) ?? '{}');

function storeBySeq(stored: string, drafts: BySeq): void {
  if (Object.keys(drafts).length > 0) localStorage.setItem(stored, JSON.stringify(drafts));
  else localStorage.removeItem(stored);
  for (const notify of watchers) notify();
}

function writeBySeq(stored: string, seq: number, text: string | null): void {
  const drafts = readBySeq(stored);
  if (text === null) delete drafts[seq];
  else drafts[seq] = text;
  storeBySeq(stored, drafts);
}

export const readRaiseDraft = (roomId: string, seq: number): string | null => readBySeq(raiseKey(roomId))[seq] ?? null;

export const useRaiseDraft = (roomId: string, seq: number) => useSyncExternalStore(watch, () => readRaiseDraft(roomId, seq));

export const writeRaiseDraft = (roomId: string, seq: number, text: string | null) => writeBySeq(raiseKey(roomId), seq, text);

export const readReplyDrafts = (roomId: string): BySeq => readBySeq(replyKey(roomId));

export const useReplyDraft = (roomId: string, seq: number) => useSyncExternalStore(watch, () => readReplyDrafts(roomId)[seq] ?? '');

export const useStoredReplies = (roomIds: string[]) =>
  useSyncExternalStore(watch, () => roomIds.map((roomId) => localStorage.getItem(replyKey(roomId)) ?? '').join());

export const writeReplyDraft = (roomId: string, seq: number, text: string) => writeBySeq(replyKey(roomId), seq, text || null);

export function keepRaiseDrafts(roomId: string, open: number[]): void {
  const drafts = readBySeq(raiseKey(roomId));
  const closed = Object.keys(drafts).filter((seq) => !open.includes(Number(seq)));
  if (closed.length === 0) return;
  for (const seq of closed) delete drafts[seq];
  storeBySeq(raiseKey(roomId), drafts);
}

export const readMessageDraft = (roomId: string): string => localStorage.getItem(messageKey(roomId)) ?? '';

export interface PendingImage {
  key: string;
  preview: string;
  id: string | null;
}

export interface Attempt {
  body: string;
  clientId: string;
  blind: boolean;
  attachments: string[];
}

interface Unsent {
  images: PendingImage[];
  blind: boolean;
  sending: boolean;
  // Cuántas veces se vació: al sumar una se vacía el campo que esté a la vista, aunque no sea el que mandó el mensaje.
  emptied: number;
  problem: Kept;
  // El envío que quedó sin respuesta: repetirlo conserva el clientId, porque el primero pudo haberse guardado.
  unconfirmed: Attempt | null;
}

// Vive en la memoria: una imagen no entra en localStorage. Sigue ahí al cambiar de sala o de pestaña, no al cerrar la app.
const unsent = new Map<string, Unsent>();
const NOTHING_UNSENT: Unsent = { images: [], blind: false, sending: false, emptied: 0, problem: '', unconfirmed: null };

export const useUnsent = (roomId: string) => useSyncExternalStore(watch, () => unsent.get(roomId) ?? NOTHING_UNSENT);

export function changeUnsent(roomId: string, change: (now: Unsent) => Partial<Unsent>): void {
  const now = unsent.get(roomId) ?? NOTHING_UNSENT;
  unsent.set(roomId, { ...now, ...change(now) });
  for (const notify of watchers) notify();
}

// since: la mesa en la que se escribió. Lo que quedó de una anterior no pasa a la siguiente.
export function readMesaDraft(roomId: string, since: number): string {
  const { text = '', since: written } = JSON.parse(localStorage.getItem(mesaKey(roomId)) ?? '{}');
  return written === since ? text : '';
}

export const useMesaDraft = (roomId: string, since: number) => useSyncExternalStore(watch, () => readMesaDraft(roomId, since));

export function writeMesaDraft(roomId: string, since: number, text: string): void {
  if (text) localStorage.setItem(mesaKey(roomId), JSON.stringify({ since, text }));
  else localStorage.removeItem(mesaKey(roomId));
  for (const notify of watchers) notify();
}

// Solo hacia adelante: otra ventana que quedó con datos viejos no borra lo que se escribió en una mesa posterior.
export function keepMesaDraft(roomId: string, since: number): void {
  const stored = localStorage.getItem(mesaKey(roomId));
  if (stored !== null && JSON.parse(stored).since < since) localStorage.removeItem(mesaKey(roomId));
}

// Lo que quedó escrito o adjunto sin mandar, también para la mesa.
export const useHasUnsent = ({ id, linkedSince }: Room) =>
  useSyncExternalStore(
    watch,
    () => readMessageDraft(id).trim() !== '' || (unsent.get(id)?.images.length ?? 0) > 0 || (linkedSince !== null && readMesaDraft(id, linkedSince).trim() !== ''),
  );
