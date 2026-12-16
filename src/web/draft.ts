export interface Draft {
  text: string;
  baseContent: string;
  baseVersion: number;
}

const key = (roomId: string) => `documento:${roomId}`;

export function readDraft(roomId: string): Draft | null {
  return JSON.parse(sessionStorage.getItem(key(roomId)) ?? 'null');
}

export function writeDraft(roomId: string, draft: Draft | null): void {
  if (draft && draft.text !== draft.baseContent) sessionStorage.setItem(key(roomId), JSON.stringify(draft));
  else sessionStorage.removeItem(key(roomId));
}
