import { useCallback, useEffect, useRef, useState } from 'react';
import type { PendingChanges, Room } from '../shared/types.ts';
import { fetchChanges } from './api.ts';
import type { Failed } from './LoadFailed.tsx';

export function useChanges({ id, repoVersion }: Room) {
  const [view, setView] = useState<PendingChanges | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  const askedRef = useRef(0);
  const shownRef = useRef(0);

  // Una respuesta vieja no puede tapar la de un pedido posterior.
  const load = useCallback(async (request: () => Promise<PendingChanges>) => {
    const attempt = ++askedRef.current;
    const loaded = await request();
    if (attempt > shownRef.current) {
      shownRef.current = attempt;
      setView(loaded);
      setFailed(null);
    }
    return loaded;
  }, []);

  const refresh = useCallback(() => {
    load(() => fetchChanges(id)).catch((error: unknown) => setFailed({ error }));
  }, [load, id]);

  const retry = () => {
    setFailed(null);
    refresh();
  };

  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh, repoVersion]);

  return { view, load, refresh, failed, retry };
}
