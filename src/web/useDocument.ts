import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocumentView } from '../shared/types.ts';
import { fetchDocument } from './api.ts';

const OUTDATED_POLL_MS = 5_000;

export type LoadDocument = (request: () => Promise<DocumentView>) => Promise<DocumentView>;

export function useDocument(roomId: string, version: number) {
  const [view, setView] = useState<DocumentView | null>(null);
  const [failed, setFailed] = useState(false);
  const latestRef = useRef(0);

  const load: LoadDocument = useCallback(async (request) => {
    const attempt = ++latestRef.current;
    const loaded = await request();
    // Una respuesta vieja no puede hacer retroceder lo que ya se ve.
    if (attempt === latestRef.current) {
      setView(loaded);
      setFailed(false);
    }
    return loaded;
  }, []);

  const refresh = useCallback(() => {
    load(() => fetchDocument(roomId)).catch(() => setFailed(true));
  }, [load, roomId]);

  useEffect(refresh, [refresh, version]);

  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const outdated = view?.file.state === 'outdated';
  useEffect(() => {
    if (!outdated) return;
    const timer = setInterval(refresh, OUTDATED_POLL_MS);
    return () => clearInterval(timer);
  }, [outdated, refresh]);

  return { view, failed, load };
}
