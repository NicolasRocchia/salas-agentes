import { useSyncExternalStore } from 'react';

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

const key = (roomId: string) => `documento:${roomId}`;
const commitKey = (roomId: string) => `commit:${roomId}`;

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

export function readCommitDraft(roomId: string): CommitDraft | null {
  return JSON.parse(localStorage.getItem(commitKey(roomId)) ?? 'null');
}

export function writeCommitDraft(roomId: string, draft: CommitDraft | null): void {
  if (draft?.text.trim()) localStorage.setItem(commitKey(roomId), JSON.stringify(draft));
  else localStorage.removeItem(commitKey(roomId));
}
