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

export interface CommitDrafts {
  draft: CommitDraft | null;
  // Lo que había escrito la persona antes de elegir la propuesta del agente.
  replaced: CommitDraft | null;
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

export function readCommitDrafts(roomId: string): CommitDrafts {
  const { replaced = null, ...draft } = JSON.parse(localStorage.getItem(commitKey(roomId)) ?? '{}');
  return { draft: draft.text ? draft : null, replaced };
}

export function writeCommitDrafts(roomId: string, { draft, replaced }: CommitDrafts): void {
  const written = draft?.text.trim() ? draft : null;
  if (written || replaced) localStorage.setItem(commitKey(roomId), JSON.stringify({ ...written, replaced }));
  else localStorage.removeItem(commitKey(roomId));
}
