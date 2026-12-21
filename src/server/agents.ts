import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { COLORS } from './colors.ts';
import { HUMAN_ID, transaction } from './db.ts';
import { RequestError } from './errors.ts';
import { nameKey } from '../shared/names.ts';

export const MAX_NAME_CHARS = 32;
const VALID_NAME = new RegExp(`^[\\p{L}\\p{N}_-]{1,${MAX_NAME_CHARS}}$`, 'u');

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
// El permiso va en el token: las key que reparte room_join, sin que la persona intervenga, nunca lo llevan.
const REMOTE_PREFIX = 'salas_remoto_';
export const newToken = (remote = false) =>
  `${remote ? REMOTE_PREFIX : 'salas_'}${randomBytes(32).toString('base64url')}`;
export const isRemoteToken = (token: string) => token.startsWith(REMOTE_PREFIX);

interface NewAgent {
  id: string;
  name: string;
  token: string;
}

interface AgentRow {
  id: string;
  name: string;
  adapter: string;
}

function validName(rawName: string): string {
  const name = rawName.trim().normalize('NFC');
  if (!VALID_NAME.test(name)) {
    throw new RequestError(400, `El nombre lleva hasta ${MAX_NAME_CHARS} letras, números o guiones, sin espacios.`);
  }
  return name;
}

export class Agents {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  create(rawName: string, remote = false): NewAgent {
    return transaction(this.#db, () => this.insertExternal(rawName, remote));
  }

  // Sin transacción propia: quien la llama ya abrió una.
  insertExternal(rawName: string, remote = false): NewAgent {
    const name = validName(rawName);
    const taken = this.#byName(name);
    if (taken) {
      throw new RequestError(409, `Ya existe "${taken.name}". Elegí otro nombre, por ejemplo "${this.#freeName(name)}".`);
    }
    const token = newToken(remote);
    const id = this.#insert({ name, adapter: 'external', tokenHash: hashToken(token), model: null });
    return { id, name, token };
  }

  // La credencial es el permiso: vale por la entrada remota y solo para esa sala.
  createGuest(rawName: string, roomReference: string, convenes = false): NewAgent & { roomId: string } {
    return transaction(this.#db, () => {
      const rooms = this.#db.prepare('SELECT id, name FROM rooms').all() as { id: string; name: string }[];
      const found = rooms.filter(({ id, name }) => id === roomReference || nameKey(name) === nameKey(roomReference));
      if (found.length !== 1) {
        throw new RequestError(404, found.length > 1 ? 'Hay varias salas con ese nombre: usá el id.' : 'No existe esa sala.');
      }
      const linked = this.#db
        .prepare(
          `SELECT 1 FROM agents a WHERE a.guest_room = ? AND a.guest_convenes = 1
           AND NOT EXISTS (SELECT 1 FROM room_agents ra WHERE ra.room_id = a.guest_room AND ra.agent_id = a.id AND ra.present = 0)`,
        )
        .get(found[0]!.id);
      if (convenes && linked) throw new RequestError(409, 'Esa sala ya pertenece a una mesa. Para cambiarla, quitá antes a su participante.');
      const guest = this.insertExternal(rawName, true);
      this.#db.prepare('UPDATE agents SET guest_room = ?, guest_convenes = ? WHERE id = ?').run(found[0]!.id, Number(convenes), guest.id);
      return { ...guest, roomId: found[0]!.id };
    });
  }

  freeName(rawName: string): string {
    const name = validName(rawName);
    return this.#byName(name) ? this.#freeName(name) : name;
  }

  idByName(rawName: string): string | undefined {
    return this.#byName(rawName)?.id;
  }

  guestsOf(roomId: string): { id: string; name: string; active: boolean }[] {
    return this.#db
      .prepare('SELECT id, name, token_hash IS NOT NULL AS active FROM agents WHERE guest_room = ? ORDER BY rowid')
      .all(roomId)
      .map(({ active, ...guest }) => ({ ...guest, active: active === 1 })) as { id: string; name: string; active: boolean }[];
  }

  renewGuest(id: string): { name: string; token: string } {
    const token = newToken(true);
    const { changes } = this.#db.prepare('UPDATE agents SET token_hash = ? WHERE id = ? AND guest_room IS NOT NULL').run(hashToken(token), id);
    if (changes === 0) throw new RequestError(404, 'Ese invitado no existe.');
    return { name: this.nameOf(id), token };
  }

  revokeGuest(id: string): void {
    this.#db.prepare('UPDATE agents SET token_hash = NULL WHERE id = ? AND guest_room IS NOT NULL').run(id);
  }

  // Solo para un invitado que no llegó a entrar a su sala: después ya hay eventos a su nombre.
  discardGuest(id: string): void {
    this.#db.prepare('DELETE FROM agents WHERE id = ? AND guest_room IS NOT NULL AND NOT EXISTS (SELECT 1 FROM room_agents WHERE agent_id = ?)').run(id, id);
  }

  guestRoom(id: string): string | null {
    const agent = this.#db.prepare('SELECT guest_room AS room FROM agents WHERE id = ?').get(id);
    return (agent?.room as string | null | undefined) ?? null;
  }

  // Sin transacción propia: quien la llama ya abrió una. Nunca reutiliza un agente: si el nombre está tomado, busca otro.
  insertManaged(rawName: string, adapter: string, model: string | null): { id: string; name: string } {
    const wanted = validName(rawName);
    const name = this.#byName(wanted) ? this.#freeName(wanted) : wanted;
    return { id: this.#insert({ name, adapter, tokenHash: null, model }), name };
  }

  ensureManaged(rawName: string, adapter: string, model: string | null): string {
    const name = validName(rawName);
    return transaction(this.#db, () => {
      const existing = this.#byName(name);
      if (!existing) return this.#insert({ name, adapter, tokenHash: null, model });
      if (existing.adapter !== adapter) {
        throw new RequestError(409, `"${existing.name}" ya existe y es de otro tipo. Elegí otro nombre.`);
      }
      this.#db.prepare('UPDATE agents SET model = ? WHERE id = ?').run(model, existing.id);
      return existing.id;
    });
  }

  renewToken(rawName: string, remote = false): { name: string; token: string } {
    const token = newToken(remote);
    const name = transaction(this.#db, () => {
      const agent = this.#byName(rawName);
      if (agent?.adapter !== 'external') {
        throw new RequestError(404, `No hay un agente externo llamado "${rawName}".`);
      }
      if (!remote && this.guestRoom(agent.id)) {
        throw new RequestError(400, `"${agent.name}" es un invitado: su token se renueva con --remoto.`);
      }
      this.#db.prepare('UPDATE agents SET token_hash = ? WHERE id = ?').run(hashToken(token), agent.id);
      return agent.name;
    });
    return { name, token };
  }

  renameHuman(rawName: string): { before: string; after: string } | null {
    const name = validName(rawName);
    return transaction(this.#db, () => {
      const before = this.nameOf(HUMAN_ID);
      if (before === name) return null;
      const taken = this.#byName(name);
      if (taken && taken.id !== HUMAN_ID) {
        throw new RequestError(409, `Ya hay un participante llamado "${taken.name}". Elegí otro nombre.`);
      }
      this.#db.prepare('UPDATE agents SET name = ? WHERE id = ?').run(name, HUMAN_ID);
      return { before, after: name };
    });
  }

  taskSecret(id: string): string | undefined {
    const agent = this.#db.prepare('SELECT token_hash AS hash FROM agents WHERE id = ?').get(id);
    return (agent?.hash as string | null | undefined) ?? undefined;
  }

  idByToken(token: string): string | undefined {
    const agent = this.#db.prepare('SELECT id FROM agents WHERE token_hash = ?').get(hashToken(token));
    return agent?.id as string | undefined;
  }

  nameOf(id: string): string {
    return this.#db.prepare('SELECT name FROM agents WHERE id = ?').get(id)!.name as string;
  }

  #freeName(name: string): string {
    for (let number = 2; ; number++) {
      const suffix = `-${number}`;
      const candidate = [...name].slice(0, MAX_NAME_CHARS - suffix.length).join('') + suffix;
      if (!this.#byName(candidate)) return candidate;
    }
  }

  #insert(agent: { name: string; adapter: string; tokenHash: string | null; model: string | null }): string {
    const { total } = this.#db
      .prepare(`SELECT COUNT(*) AS total FROM agents WHERE adapter NOT IN ('human', 'system')`)
      .get() as { total: number };
    const id = randomUUID();
    this.#db
      .prepare('INSERT INTO agents (id, name, adapter, token_hash, color, model) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, agent.name, agent.adapter, agent.tokenHash, COLORS[total % COLORS.length]!, agent.model);
    return id;
  }

  #byName(name: string): AgentRow | undefined {
    const agents = this.#db.prepare('SELECT id, name, adapter FROM agents').all() as unknown as AgentRow[];
    return agents.find((agent) => nameKey(agent.name) === nameKey(name));
  }
}
