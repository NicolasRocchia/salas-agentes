import { useCallback, useEffect, useState } from 'react';
import type { Room } from '../shared/types.ts';

const READY = 'leido:listo';
const keyOf = (roomId: string) => `leido:${roomId}`;

function stored(roomId: string): number | undefined {
  const value = localStorage.getItem(keyOf(roomId));
  return value === null ? undefined : Number(value) || 0;
}

export function useReads(rooms: Room[] | null) {
  const [, setChanges] = useState(0);
  const changed = useCallback(() => setChanges((count) => count + 1), []);

  useEffect(() => {
    if (!rooms) return;
    const known = localStorage.getItem(READY) !== null;
    const fresh = rooms.filter(({ id }) => stored(id) === undefined);
    for (const { id, lastMessageSeq } of fresh) localStorage.setItem(keyOf(id), String(known ? 0 : lastMessageSeq));
    localStorage.setItem(READY, '1');
    if (fresh.length > 0) changed();
  }, [rooms, changed]);

  useEffect(() => {
    const onStorage = ({ key }: StorageEvent) => {
      if (key === null || key.startsWith('leido:')) changed();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [changed]);

  const markRead = useCallback(
    (roomId: string, seq: number) => {
      if ((stored(roomId) ?? 0) < seq) localStorage.setItem(keyOf(roomId), String(seq));
      changed();
    },
    [changed],
  );

  return { readOf: stored, markRead };
}
