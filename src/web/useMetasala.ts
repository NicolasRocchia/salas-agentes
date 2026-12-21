import { useCallback, useEffect, useState } from 'react';
import type { MetasalaStatus } from '../shared/types.ts';
import { fetchMetasala } from './api.ts';

const REFRESH_MS = 4000;

export function useMetasala(roomId: string, linked: boolean) {
  const [status, setStatus] = useState<MetasalaStatus | null>(null);
  const refresh = useCallback(async () => {
    const answer = await fetchMetasala(roomId).catch(() => null);
    if (answer) setStatus(answer.status);
  }, [roomId]);

  useEffect(() => {
    void refresh();
    if (!linked) return;
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh, linked]);

  return { status, setStatus };
}
