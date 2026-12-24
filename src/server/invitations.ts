import { randomUUID } from 'node:crypto';
import type { InvitationTicket } from '../shared/invitations.ts';
import { refusal } from './errors.ts';

const MAX_AGE = 10 * 60_000;
const MAX_ATTEMPTS = 256;
type Attempt = { roomId: string; code: string; expires: number; agentId: string | null };
type AttemptStatus =
  | { state: 'pending' | 'expired'; expiresAt: string; agentId: null }
  | { state: 'joined'; expiresAt: string; agentId: string };

// Correlaciona un ingreso; no guarda credenciales ni concede permisos.
export class Invitations {
  readonly #attempts = new Map<string, Attempt>();
  readonly #now: () => number;

  constructor(now = Date.now) {
    this.#now = now;
  }

  create(roomId: string, clientId: string): InvitationTicket {
    const now = this.#now();
    const previous = this.#attempts.get(clientId);
    if (previous) {
      if (previous.roomId !== roomId) throw refusal(409, 'invitation_other_room');
      this.#requireLive(previous, now);
      return this.#ticket(previous);
    }
    for (const [id, attempt] of this.#attempts) if (attempt.expires <= now) this.#attempts.delete(id);
    if (this.#attempts.size >= MAX_ATTEMPTS) throw refusal(429, 'invitations_full');
    const attempt = { roomId, code: randomUUID(), expires: now + MAX_AGE, agentId: null };
    this.#attempts.set(clientId, attempt);
    return this.#ticket(attempt);
  }

  status(roomId: string, clientId: string): AttemptStatus {
    const attempt = this.#attempts.get(clientId);
    if (!attempt || attempt.roomId !== roomId) throw refusal(404, 'invitation_unavailable');
    const expiresAt = new Date(attempt.expires).toISOString();
    // Vencer el código no borra un ingreso confirmado. El recibo dura hasta la purga.
    if (attempt.agentId !== null) return { state: 'joined', expiresAt, agentId: attempt.agentId };
    if (attempt.expires <= this.#now()) return { state: 'expired', expiresAt, agentId: null };
    return { state: 'pending', expiresAt, agentId: null };
  }

  requireOpening(roomId: string, clientId: string, code?: string): void {
    if (code === undefined) {
      if (this.#attempts.has(clientId)) throw refusal(409, 'invitation_needs_code');
      return;
    }
    const attempt = this.#find(roomId, code);
    if (this.#attempts.get(clientId) !== attempt) throw refusal(409, 'invitation_other_attempt');
    if (attempt.agentId !== null) throw refusal(409, 'invitation_used_opening');
  }

  // El ingreso debe ser síncrono. Si rechaza o revierte su transacción, el intento sigue libre.
  join<T extends { agentId: string }>(roomId: string, code: string, known: string | null, enter: () => T): { agentId: string; result: T | null } {
    const attempt = this.#find(roomId, code);
    if (attempt.agentId !== null) {
      if (known !== attempt.agentId) throw refusal(409, 'invitation_used');
      return { agentId: attempt.agentId, result: null };
    }
    const result = enter();
    attempt.agentId = result.agentId;
    return { agentId: result.agentId, result };
  }

  #find(roomId: string, code: string): Attempt {
    const attempt = [...this.#attempts.values()].find((value) => value.code === code && value.roomId === roomId);
    if (!attempt) throw refusal(404, 'invitation_missing');
    this.#requireLive(attempt, this.#now());
    return attempt;
  }

  #requireLive(attempt: Attempt, now: number): void {
    if (attempt.expires <= now) throw refusal(410, 'invitation_expired');
  }

  #ticket(attempt: Attempt): InvitationTicket {
    return { code: attempt.code, expiresAt: new Date(attempt.expires).toISOString() };
  }
}
