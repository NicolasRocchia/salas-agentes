import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './db.ts';
import { RequestError } from './errors.ts';
import { nameKey } from './names.ts';

const VALID_NAME = /^[\p{L}\p{N}_-]{1,32}$/u;
const COLORS = ['#e89468', '#5fd0ae', '#8fb4ff', '#d79bf0', '#e6d36a', '#f08fae'];

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => `salas_${randomBytes(32).toString('base64url')}`;

export class Agents {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  create(rawName: string): { name: string; token: string } {
    const name = rawName.trim().normalize('NFC');
    if (!VALID_NAME.test(name)) {
      throw new RequestError(400, 'El nombre lleva hasta 32 letras, números o guiones, sin espacios.');
    }
    const token = newToken();
    transaction(this.#db, () => {
      const taken = this.#byName(name);
      if (taken) throw new RequestError(409, `Ya existe "${taken.name}". Elegí otro nombre.`);
      const { total } = this.#db
        .prepare(`SELECT COUNT(*) AS total FROM agents WHERE token_hash IS NOT NULL`)
        .get() as { total: number };
      this.#db
        .prepare(`INSERT INTO agents (id, name, adapter, token_hash, color) VALUES (?, ?, 'external', ?, ?)`)
        .run(randomUUID(), name, hashToken(token), COLORS[total % COLORS.length]!);
    });
    return { name, token };
  }

  renewToken(rawName: string): { name: string; token: string } {
    const token = newToken();
    const name = transaction(this.#db, () => {
      const agent = this.#byName(rawName);
      if (!agent?.hasToken) throw new RequestError(404, `No hay un agente llamado "${rawName}".`);
      this.#db.prepare('UPDATE agents SET token_hash = ? WHERE id = ?').run(hashToken(token), agent.id);
      return agent.name;
    });
    return { name, token };
  }

  idByToken(token: string): string | undefined {
    const agent = this.#db.prepare('SELECT id FROM agents WHERE token_hash = ?').get(hashToken(token));
    return agent?.id as string | undefined;
  }

  #byName(name: string): { id: string; name: string; hasToken: number } | undefined {
    const agents = this.#db
      .prepare('SELECT id, name, token_hash IS NOT NULL AS hasToken FROM agents')
      .all() as { id: string; name: string; hasToken: number }[];
    return agents.find((agent) => nameKey(agent.name) === nameKey(name));
  }
}
