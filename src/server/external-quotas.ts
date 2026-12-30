import { refusal, RequestError, type ErrorCode } from './errors.ts';

export type QuotaResource = 'repo_read' | 'repo_edit' | 'doc_edit';
export type QuotaFreeze = 'limited' | 'paused' | 'stopped' | 'muted' | null;
export const REFILL_MS = 300_000;
export const QUOTA_CAPACITY = { repo_read: 200_000, repo_edit: 100, doc_edit: 10 } as const;
const SPENT = { repo_read: 'quota_spent_repo_read', repo_edit: 'quota_spent_repo_edit', doc_edit: 'quota_spent_doc_edit' } as const satisfies Record<QuotaResource, ErrorCode>;
const FROZEN = {
  limited: 'quota_frozen_limited',
  paused: 'quota_frozen_paused',
  stopped: 'quota_frozen_stopped',
  muted: 'quota_frozen_muted',
} as const satisfies Record<NonNullable<QuotaFreeze>, ErrorCode>;

export type QuotaDetails = { code: 'resource_quota'; resource: QuotaResource; retry_after_ms: number | null; retry_at: string | null; frozen: QuotaFreeze };

// Lo que el rechazo lleva para el programa del agente, aparte del mensaje: no se traduce ni viaja entre los valores de la frase.
const details = new WeakMap<RequestError, QuotaDetails>();
export const quotaDetails = (error: unknown): QuotaDetails | undefined => (error instanceof RequestError ? details.get(error) : undefined);

function withDetails(refused: RequestError, about: QuotaDetails): RequestError {
  details.set(refused, about);
  return refused;
}

function frozenQuota(resource: QuotaResource, frozen: NonNullable<QuotaFreeze>): RequestError {
  const refused = refusal(429, 'quota_exhausted_frozen', { spent: refusal(429, SPENT[resource]), state: refusal(429, FROZEN[frozen]) });
  return withDetails(refused, { code: 'resource_quota', resource, retry_after_ms: null, retry_at: null, frozen });
}

// La hora y los segundos de la frase salen de la misma demora que va en los datos.
function refillingQuota(resource: QuotaResource, delay: number, wallNow: number): RequestError {
  const until = new Date(wallNow + delay).toISOString();
  const refill = refusal(429, 'quota_refills_in', { count: Math.ceil(delay / 1000) });
  const refused = refusal(429, 'quota_exhausted_refilling', { spent: refusal(429, SPENT[resource]), refill, until });
  return withDetails(refused, { code: 'resource_quota', resource, retry_after_ms: delay, retry_at: until, frozen: null });
}

interface Bucket {
  resource: QuotaResource;
  credit: number;
  at: number;
  frozen: QuotaFreeze;
}

export class ExternalQuotas {
  readonly #rooms = new Map<string, Map<string, Map<QuotaResource, Bucket>>>();
  readonly #now: () => number;
  readonly #wall: () => number;

  constructor(now = () => Math.floor(performance.now()), wall = () => Date.now()) {
    this.#now = now;
    this.#wall = wall;
  }

  // Liquidar con el estado anterior antes de cambiarlo: no acreditar el tiempo congelado.
  sync(roomId: string, frozenFor: (agentId: string) => QuotaFreeze): void {
    const now = this.#now();
    for (const [agentId, resources] of this.#rooms.get(roomId) ?? []) {
      for (const bucket of resources.values()) {
        this.#advance(bucket, now);
        bucket.frozen = frozenFor(agentId);
      }
    }
  }

  reset(roomId: string): void {
    const now = this.#now();
    for (const resources of this.#rooms.get(roomId)?.values() ?? []) {
      for (const bucket of resources.values()) {
        bucket.credit = QUOTA_CAPACITY[bucket.resource] * REFILL_MS;
        bucket.at = now;
      }
    }
  }

  beforeRead(roomId: string, agentId: string, frozen: QuotaFreeze): void {
    const bucket = this.#bucket(roomId, agentId, 'repo_read', frozen);
    this.#check(bucket, 1);
  }

  // Comprobar y confirmar sin await entre ambos. Para escrituras, confirmar en
  // Rooms.change.onSaved, después del commit y antes de publicar el evento.
  prepare(roomId: string, agentId: string, resource: QuotaResource, units: number, frozen: QuotaFreeze, initial?: number): () => void {
    const bucket = this.#bucket(roomId, agentId, resource, frozen, initial);
    if (!Number.isInteger(units) || units < 0 || units > QUOTA_CAPACITY[resource]) throw refusal(400, 'quota_over_capacity');
    // Como antes, una lectura puede gastar el último saldo y pasarse en una respuesta.
    // Este control final evita que varias lecturas en vuelo se pasen a la vez.
    this.#check(bucket, resource === 'repo_read' ? Math.min(units, 1) : units);
    return () => {
      bucket.credit -= units * REFILL_MS;
    };
  }

  #check(bucket: Bucket, units: number): void {
    if (bucket.credit >= units * REFILL_MS) return;
    const { resource, frozen } = bucket;
    if (frozen) throw frozenQuota(resource, frozen);
    throw refillingQuota(resource, Math.ceil((units * REFILL_MS - bucket.credit) / QUOTA_CAPACITY[resource]), this.#wall());
  }

  #bucket(roomId: string, agentId: string, resource: QuotaResource, frozen: QuotaFreeze, initial: number = QUOTA_CAPACITY[resource]): Bucket {
    let agents = this.#rooms.get(roomId);
    if (!agents) this.#rooms.set(roomId, agents = new Map());
    let resources = agents.get(agentId);
    if (!resources) agents.set(agentId, resources = new Map());
    let bucket = resources.get(resource);
    const now = this.#now();
    if (!bucket) {
      bucket = { resource, credit: Math.max(0, Math.min(QUOTA_CAPACITY[resource], initial)) * REFILL_MS, at: now, frozen };
      resources.set(resource, bucket);
    }
    this.#advance(bucket, now);
    bucket.frozen = frozen;
    return bucket;
  }

  #advance(bucket: Bucket, now: number): void {
    // Crédito en unidades * milisegundos para conservar las fracciones exactamente.
    // Una lectura puede dejar deuda: dos períodos alcanzan para cancelarla y llenar la cuenta.
    const elapsed = Math.max(0, Math.min(2 * REFILL_MS, now - bucket.at));
    const capacity = QUOTA_CAPACITY[bucket.resource];
    if (!bucket.frozen) bucket.credit = Math.min(capacity * REFILL_MS, bucket.credit + elapsed * capacity);
    bucket.at = Math.max(now, bucket.at);
  }
}
