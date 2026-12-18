import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { createInvitation, fetchInvitation, Refusal } from './api.ts';
import { isWaiting, stepOf, withChanges, type Attempt } from './invitation.ts';

const POLL_MS = 2500;
const STUCK_MS = 10_000;

const attempts = new Map<string, Attempt>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function save(key: string, attempt: Attempt | null) {
  if (attempt) attempts.set(key, attempt);
  else attempts.delete(key);
  for (const listener of listeners) listener();
}

const isCurrent = (key: string, clientId: string) => attempts.get(key)?.clientId === clientId;

function update(key: string, clientId: string, changes: Partial<Attempt>) {
  const current = attempts.get(key);
  if (current?.clientId === clientId) save(key, withChanges(current, changes));
}

export function useInvitation(roomId: string, how: Attempt['how']) {
  const key = `${roomId}:${how}`;
  const attempt = useSyncExternalStore(subscribe, () => attempts.get(key) ?? null);
  const [now, setNow] = useState(Date.now);
  const step = attempt && stepOf(attempt, now);
  const clientId = attempt?.clientId;
  const lost = attempt?.problem === 'gone' || attempt?.problem === 'full';
  const watch = !attempt?.ticket || lost ? 'no' : step === 'expired' ? 'once' : 'always';

  useEffect(() => {
    if (!clientId || watch === 'no') return;
    let askedAt = 0;
    let stopped = false;
    const check = async () => {
      setNow(Date.now());
      if (Date.now() - askedAt < STUCK_MS) return;
      askedAt = Date.now();
      try {
        const status = await fetchInvitation(roomId, clientId);
        if (!stopped) update(key, clientId, { status, problem: null });
      } catch (error) {
        if (!stopped) update(key, clientId, { problem: error instanceof Refusal && error.status === 404 ? 'gone' : 'offline' });
      } finally {
        askedAt = 0;
      }
    };
    void check();
    const timer = watch === 'always' ? setInterval(check, POLL_MS) : undefined;
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [key, roomId, clientId, watch]);

  const start = useCallback(async (): Promise<Attempt | null> => {
    const current = attempts.get(key);
    if (current?.ticket && isWaiting(stepOf(current, Date.now()))) return current;
    const created: Attempt = { clientId: crypto.randomUUID(), how, ticket: null, status: null, problem: null, startedAt: Date.now(), copy: 'pending' };
    save(key, created);
    try {
      const ticket = await createInvitation(roomId, created.clientId);
      if (!isCurrent(key, created.clientId)) return null;
      update(key, created.clientId, { ticket });
      return { ...created, ticket };
    } catch (error) {
      if (!isCurrent(key, created.clientId)) return null;
      if (error instanceof Refusal && error.status === 429) {
        update(key, created.clientId, { problem: 'full' });
        return null;
      }
      save(key, null);
      throw error;
    }
  }, [key, roomId, how]);

  const change = useCallback((id: string, changes: Partial<Attempt>) => update(key, id, changes), [key]);
  const forget = useCallback(() => save(key, null), [key]);

  return { attempt, step, start, change, forget };
}
