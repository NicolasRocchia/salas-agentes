import type { DatabaseSync } from 'node:sqlite';
import type { Ask } from '../shared/types.ts';
import { RequestError } from './errors.ts';

export const MAX_ASK_CHARS = 140;

export function normalizeAsk(text: string): string {
  const ask = text.replace(/\p{Bidi_Control}/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').trim();
  if (!/[^\s\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(ask)) throw new RequestError(400, 'El pedido está vacío: no se publicó nada. Escribí en ask qué necesitás de la persona, o no lo mandes.');
  const { length } = [...ask];
  if (length > MAX_ASK_CHARS) {
    throw new RequestError(400, `El pedido tiene ${length} caracteres y el máximo es ${MAX_ASK_CHARS}: no se publicó nada. Acortalo y dejá el detalle en el mensaje.`);
  }
  return ask;
}

export type AskChange = { seq: number } & ({ opens: Ask } | { closes: number[] } | { leaves: string });

export function openAsks(changes: AskChange[], upTo = Number.MAX_SAFE_INTEGER): Ask[] {
  const open = new Map<string, Ask>();
  for (const change of changes) {
    if (change.seq > upTo) break;
    if ('opens' in change) {
      open.delete(change.opens.agentId);
      open.set(change.opens.agentId, change.opens);
    } else if ('leaves' in change) open.delete(change.leaves);
    else for (const ask of open.values()) if (change.closes.includes(ask.seq)) open.delete(ask.agentId);
  }
  return [...open.values()];
}

interface Row {
  seq: number;
  type: string;
  author: string;
  ask: string | null;
  closes: string | null;
  agent: string | null;
  at: string;
}

function toChange({ seq, type, author, ask, closes, agent, at }: Row): AskChange {
  if (type === 'leave') return { seq, leaves: agent ?? author };
  return ask === null ? { seq, closes: JSON.parse(closes ?? '[]') } : { seq, opens: { seq, agentId: author, text: ask, at } };
}

export class AskLog {
  readonly #db: DatabaseSync;
  readonly #known = new Map<string, { upTo: number; changes: AskChange[] }>();

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  open(roomId: string, upTo?: number): Ask[] {
    return openAsks(this.#changes(roomId), upTo);
  }

  wasOpenedBy(roomId: string, agentId: string, seq: number): boolean {
    return this.#changes(roomId).some((change) => 'opens' in change && change.seq === seq && change.opens.agentId === agentId);
  }

  #changes(roomId: string): AskChange[] {
    const known = this.#known.get(roomId) ?? { upTo: 0, changes: [] };
    const last = this.#db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE room_id = ?').get(roomId)!.seq as number;
    if (last === known.upTo) return known.changes;
    const added = this.#db
      .prepare(
        `SELECT seq, type, author, created_at AS at, json_extract(meta, '$.ask') AS ask,
                json_extract(meta, '$.closes') AS closes, json_extract(meta, '$.agent') AS agent
         FROM events WHERE room_id = ? AND seq > ? AND seq <= ?
           AND (type IN ('ask_done', 'leave') OR (type = 'message' AND json_extract(meta, '$.ask') IS NOT NULL))
         ORDER BY seq`,
      )
      .all(roomId, known.upTo, last) as unknown as Row[];
    const changes = [...known.changes, ...added.map(toChange)];
    // Si la transacción se deshace, otro evento vuelve a usar ese seq.
    if (!this.#db.isTransaction) this.#known.set(roomId, { upTo: last, changes });
    return changes;
  }
}
