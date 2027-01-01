import type { ChangesMark } from '../shared/types.ts';

export const MAX_NOTE_CHARS = 200;

export interface SavedMark {
  by: string;
  ready: boolean;
  note: string;
  version: number;
  at: string;
}

// La dejó quien edita: se borra al elegir a otro o si se va. «Listos» vale solo para la versión que vio.
export function markOf(saved: string | null, repoVersion: number, people: { id: string; name: string }[]): ChangesMark | null {
  if (saved === null) return null;
  const { by, ready, note, version, at } = JSON.parse(saved) as SavedMark;
  const { name } = people.find(({ id }) => id === by)!;
  if (!ready) return { state: 'preparing', by: name, note, at };
  return version === repoVersion ? { state: 'ready', by: name, note, at } : { state: 'changed', by: name, note: null, at };
}
