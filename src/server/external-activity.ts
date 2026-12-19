import type { ExternalPresence } from '../shared/types.ts';

type Entry = { calls: Set<symbol>; lastContactAt: string };

export class ExternalActivity {
  readonly #entries = new Map<string, Entry>();
  readonly #changed: (roomId: string) => void;
  readonly #now: () => string;

  constructor(changed: (roomId: string) => void, now = () => new Date().toISOString()) {
    this.#changed = changed;
    this.#now = now;
  }

  #key(roomId: string, agentId: string): string {
    return JSON.stringify([roomId, agentId]);
  }

  #record(roomId: string, agentId: string): Entry {
    const key = this.#key(roomId, agentId);
    const entry = this.#entries.get(key) ?? { calls: new Set<symbol>(), lastContactAt: '' };
    entry.lastContactAt = this.#now();
    this.#entries.set(key, entry);
    return entry;
  }

  touch(roomId: string, agentId: string): void {
    this.#record(roomId, agentId);
    this.#changed(roomId);
  }

  beginWait(roomId: string, agentId: string): () => void {
    const key = this.#key(roomId, agentId);
    const entry = this.#record(roomId, agentId);
    const call = Symbol();
    entry.calls.add(call);
    this.#changed(roomId);
    return () => {
      // Una salida y un nuevo ingreso no permiten que un finalizador viejo altere la sesión nueva.
      if (this.#entries.get(key) !== entry || !entry.calls.delete(call)) return;
      entry.lastContactAt = this.#now();
      this.#changed(roomId);
    };
  }

  snapshot(roomId: string, agentId: string): ExternalPresence {
    const entry = this.#entries.get(this.#key(roomId, agentId));
    return { waiting: (entry?.calls.size ?? 0) > 0, lastContactAt: entry?.lastContactAt ?? null };
  }

  forget(roomId: string, agentId: string): void {
    if (this.#entries.delete(this.#key(roomId, agentId))) this.#changed(roomId);
  }
}
