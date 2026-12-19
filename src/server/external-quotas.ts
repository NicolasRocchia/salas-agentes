import { RequestError } from './errors.ts';

export type QuotaResource = 'repo_read' | 'repo_edit' | 'doc_edit';
export type QuotaFreeze = 'limited' | 'paused' | 'stopped' | 'muted' | null;
export const REFILL_MS = 300_000;
export const QUOTA_CAPACITY = { repo_read: 200_000, repo_edit: 100, doc_edit: 10 } as const;
const labels = { repo_read: 'lectura del repo (200.000 bytes)', repo_edit: 'edición del repo (100 ediciones)', doc_edit: 'edición del documento (10 ediciones)' };
const frozenLabels = { paused: 'la sala esté en pausa', stopped: 'la sala esté detenida', muted: 'estés en silencio' };

export class QuotaError extends RequestError {
  readonly details: { code: 'resource_quota'; resource: QuotaResource; retry_after_ms: number | null; retry_at: string | null; frozen: QuotaFreeze };

  constructor(resource: QuotaResource, delay: number | null, frozen: QuotaFreeze, wallNow: number) {
    const seconds = Math.ceil((delay ?? 0) / 1000);
    const retryAt = delay === null ? null : new Date(wallNow + delay).toISOString();
    const next = frozen === 'limited'
      ? 'La sala tiene tope: el cupo se llena cuando escribe la persona; si quita el tope, empieza a reponerse solo.'
      : frozen
        ? `El cupo no se renueva mientras ${frozenLabels[frozen]}.`
        : `Se renueva solo: podés reintentar en ${seconds} ${seconds === 1 ? 'segundo' : 'segundos'}. Seguí escuchando con wait y until=${retryAt}: si vuelve antes, aunque sea vacío, pedí la misma hora. El plazo puede cambiar si otra sesión tuya consume. No hace falta pedirle a la persona que escriba.`;
    const listen = frozen ? ' Seguí escuchando con wait y un timeout de hasta 200: puede no avisar del cambio de esa condición. Cada vez que vuelva sin novedades, llamá a read y comprobá si cambió.' : '';
    super(429, `Se agotó tu cupo de ${labels[resource]}. ${next}${listen} Antes de reintentar, leé las novedades con read y comprobá que la tarea sigue vigente. Los permisos se revisan otra vez. No publiques un aviso por cada espera: avisá solo si alguien espera tu resultado.`);
    this.details = { code: 'resource_quota', resource, retry_after_ms: delay, retry_at: retryAt, frozen };
  }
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
    if (!Number.isInteger(units) || units < 0 || units > QUOTA_CAPACITY[resource]) throw new RequestError(400, 'La operación supera la capacidad del cupo. Pedí una respuesta más chica.');
    // Como antes, una lectura puede gastar el último saldo y pasarse en una respuesta.
    // Este control final evita que varias lecturas en vuelo se pasen a la vez.
    this.#check(bucket, resource === 'repo_read' ? Math.min(units, 1) : units);
    return () => {
      bucket.credit -= units * REFILL_MS;
    };
  }

  #check(bucket: Bucket, units: number): void {
    const capacity = QUOTA_CAPACITY[bucket.resource];
    if (bucket.credit >= units * REFILL_MS) return;
    const delay = bucket.frozen ? null : Math.ceil((units * REFILL_MS - bucket.credit) / capacity);
    throw new QuotaError(bucket.resource, delay, bucket.frozen, this.#wall());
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
