import { useCallback, useEffect, useRef, useState } from 'react';
import type { PendingChanges, Room } from '../shared/types.ts';
import { fetchChanges } from './api.ts';

export function useChanges({ id, repoVersion }: Room) {
  const [view, setView] = useState<PendingChanges | null>(null);
  const [failed, setFailed] = useState(false);

  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++latest.current;
    try {
      const fetched = await fetchChanges(id);
      if (request !== latest.current) return;
      setView(fetched);
      setFailed(false);
    } catch {
      if (request === latest.current) setFailed(true);
    }
  }, [id]);

  useEffect(() => {
    void refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh, repoVersion]);

  return { view, setView, failed };
}
