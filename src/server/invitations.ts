import { randomUUID } from 'node:crypto';
import type { InvitationTicket } from '../shared/invitations.ts';
import { RequestError } from './errors.ts';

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
      if (previous.roomId !== roomId) throw new RequestError(409, 'Ese intento corresponde a otra sala.');
      this.#requireLive(previous, now);
      return this.#ticket(previous);
    }
    for (const [id, attempt] of this.#attempts) if (attempt.expires <= now) this.#attempts.delete(id);
    if (this.#attempts.size >= MAX_ATTEMPTS) throw new RequestError(429, 'Hay demasiadas invitaciones recientes. Esperá un momento.');
    const attempt = { roomId, code: randomUUID(), expires: now + MAX_AGE, agentId: null };
    this.#attempts.set(clientId, attempt);
    return this.#ticket(attempt);
  }

  status(roomId: string, clientId: string): AttemptStatus {
    const attempt = this.#attempts.get(clientId);
    if (!attempt || attempt.roomId !== roomId) throw new RequestError(404, 'La invitación ya no está disponible. Creá otra.');
    const expiresAt = new Date(attempt.expires).toISOString();
    // Vencer el código no borra un ingreso confirmado. El recibo dura hasta la purga.
    if (attempt.agentId !== null) return { state: 'joined', expiresAt, agentId: attempt.agentId };
    if (attempt.expires <= this.#now()) return { state: 'expired', expiresAt, agentId: null };
    return { state: 'pending', expiresAt, agentId: null };
  }

  requireOpening(roomId: string, clientId: string, code?: string): void {
    if (code === undefined) {
      if (this.#attempts.has(clientId)) throw new RequestError(409, 'Este intento tiene una invitación. Incluí su código al abrir la ventana.');
      return;
    }
    const attempt = this.#find(roomId, code);
    if (this.#attempts.get(clientId) !== attempt) throw new RequestError(409, 'La invitación corresponde a otro intento.');
    if (attempt.agentId !== null) throw new RequestError(409, 'La invitación ya se usó. Consultá el estado antes de abrir otra ventana.');
  }

  // El ingreso debe ser síncrono. Si rechaza o revierte su transacción, el intento sigue libre.
  join<T extends { agentId: string }>(roomId: string, code: string, known: string | null, enter: () => T): { agentId: string; result: T | null } {
    const attempt = this.#find(roomId, code);
    if (attempt.agentId !== null) {
      if (known !== attempt.agentId) throw new RequestError(409, 'La invitación ya se usó. No se recupera la key: quitá al agente sin conexión e invitá de nuevo.');
      return { agentId: attempt.agentId, result: null };
    }
    const result = enter();
    attempt.agentId = result.agentId;
    return { agentId: result.agentId, result };
  }

  #find(roomId: string, code: string): Attempt {
    const attempt = [...this.#attempts.values()].find((value) => value.code === code && value.roomId === roomId);
    if (!attempt) throw new RequestError(404, 'La invitación no existe para esta sala o ya no está disponible. Pedí otra.');
    this.#requireLive(attempt, this.#now());
    return attempt;
  }

  #requireLive(attempt: Attempt, now: number): void {
    if (attempt.expires <= now) throw new RequestError(410, 'La invitación venció. Creá otra con un intento nuevo.');
  }

  #ticket(attempt: Attempt): InvitationTicket {
    return { code: attempt.code, expiresAt: new Date(attempt.expires).toISOString() };
  }
}
