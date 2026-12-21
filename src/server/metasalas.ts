import type { DatabaseSync } from 'node:sqlite';
import { MESA_PROTOCOL } from '../shared/network.ts';
import type { MetasalaStatus } from '../shared/types.ts';
import { MAX_NAME_CHARS, type Agents } from './agents.ts';
import { Bridge, LocalUp, RemoteUp, UNREACHABLE } from './bridge.ts';
import { HUMAN_ID } from './db.ts';
import { RequestError } from './errors.ts';
import { MCP_PATH } from './mcp-route.ts';
import type { Rooms } from './rooms.ts';
import type { Outlet } from './tunnel.ts';

interface Link {
  roomId: string;
  role: 'host' | 'member';
  linkId: string;
  metaRoom: string;
  voiceId: string | null;
  // Para quien se unió: con qué voz lo conoce la PC que guarda la mesa.
  remoteVoice: string | null;
  url: string | null;
  token: string | null;
  lowered: number;
  raised: number;
  caughtUp: number;
}

interface MetasalasOptions {
  db: DatabaseSync;
  agents: Agents;
  rooms: Rooms;
  outlet: Outlet;
  retryMs?: number;
}

export type Invited = { name: string } | { voiceId: string };

const CODE_PREFIX = 'mesa-';
const LINK_NAME = 'Mesa';
const ALREADY = 'Esta sala ya pertenece a una mesa. Para cambiarla, salí antes de esa.';
const NOT_HOST = 'Eso lo hace la sala que creó la mesa.';
const BAD_CODE = 'Ese código de invitación no es válido. Copialo entero, como te lo pasaron.';
const OTHER_VERSION = 'Ese código lo generó otra versión de Salas. Las dos PCs tienen que tener la misma: actualizalas y pedí un código nuevo.';
const OTHER_VOICE = 'Ese código es de otra sala de la mesa. Si a esta la quitaron y la volvieron a invitar, salí de la mesa y entrá de nuevo con ese código.';
const LEFT_MEANWHILE = 'La sala salió de la mesa mientras se conectaba. No se volvió a unir.';
const NO_VOICE = 'Esa sala no está en esta mesa.';
const LOOPBACK = new Set(['127.0.0.1', 'localhost']);
const JOIN_TIMEOUT_MS = 20_000;
const LEAVE_TIMEOUT_MS = 10_000;
const JOINING = 'Esta sala ya se está uniendo a una mesa. Esperá a que termine.';
const OLD_LINK = 'Esta sala se unió a la mesa con una versión anterior de Salas. Salí de la mesa y entrá de nuevo con el código.';

const SELECT = `SELECT room_id AS roomId, role, link_id AS linkId, meta_room AS metaRoom, voice_id AS voiceId, remote_voice AS remoteVoice, url, token,
  lowered, raised, caught_up AS caughtUp FROM metasala_links`;

const cleanName = (raw: string): string => raw.normalize('NFC').trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '');
const voiceName = (raw: string): string => [...cleanName(raw)].slice(0, MAX_NAME_CHARS - 3).join('') || 'Sala';

function readCode(code: string): { url: string; room: string; token: string; voice: string } {
  let read: { v?: unknown; a?: unknown; url: string; room: string; token: string };
  try {
    const packed = code.trim();
    if (!packed.startsWith(CODE_PREFIX)) throw new Error();
    const { v, u, r, t, a } = JSON.parse(Buffer.from(packed.slice(CODE_PREFIX.length), 'base64url').toString('utf8'));
    const origin = new URL(u);
    const allowed = origin.protocol === 'https:' || (origin.protocol === 'http:' && LOOPBACK.has(origin.hostname));
    if (!allowed || typeof r !== 'string' || typeof t !== 'string' || !r || !t) throw new Error();
    read = { v, a, url: `${origin.origin}${MCP_PATH}`, room: r, token: t };
  } catch {
    throw new RequestError(400, BAD_CODE);
  }
  const { v, a, ...rest } = read;
  if (v !== MESA_PROTOCOL || typeof a !== 'string' || !a) throw new RequestError(400, OTHER_VERSION);
  return { ...rest, voice: a };
}

export class Metasalas {
  #db: DatabaseSync;
  #agents: Agents;
  #rooms: Rooms;
  #outlet: Outlet;
  #retryMs: number | undefined;
  #bridges = new Map<string, Bridge>();
  #joining = new Set<string>();
  #changes = new Map<string, number>();

  constructor({ db, agents, rooms, outlet, retryMs }: MetasalasOptions) {
    this.#db = db;
    this.#agents = agents;
    this.#rooms = rooms;
    this.#outlet = outlet;
    this.#retryMs = retryMs;
  }

  start(): void {
    for (const link of this.#db.prepare(SELECT).all() as unknown as Link[]) this.#run(link);
    this.#syncOutlet();
  }

  async close(): Promise<void> {
    for (const bridge of this.#bridges.values()) bridge.stop();
    this.#bridges.clear();
    await this.#outlet.stop();
  }

  // Por la entrada pública solo pasa la voz de una mesa que esta PC sigue guardando: salir de la mesa la cierra para todas.
  isVoice(agentId: string): boolean {
    return (
      this.#db
        .prepare(`SELECT 1 FROM agents a JOIN metasala_links l ON l.meta_room = a.guest_room AND l.role = 'host' WHERE a.id = ?`)
        .get(agentId) !== undefined
    );
  }

  status(roomId: string): MetasalaStatus | null {
    const link = this.#link(roomId);
    if (!link) return null;
    const problem = this.#bridges.get(roomId)?.problem ?? null;
    const { url, problem: outletProblem } = this.#outlet.state;
    return {
      role: link.role,
      connected: problem === null,
      problem,
      outlet: link.role === 'host' ? { ready: url !== null, problem: outletProblem } : null,
      voices: link.role === 'host' ? this.#voices(link) : [],
    };
  }

  create(roomId: string): MetasalaStatus {
    const room = this.#rooms.find(roomId);
    if (room.metasala || this.#link(roomId)) throw new RequestError(409, ALREADY);
    const link = this.#enter(roomId);
    try {
      const meta = this.#rooms.create(`Mesa de ${room.name}`.slice(0, 80), undefined, true);
      const voice = this.#agents.createGuest(this.#agents.freeName(voiceName(room.name)), meta.id);
      // La voz propia escribe desde adentro: su credencial no hace falta y no tiene por qué existir.
      this.#agents.revokeGuest(voice.id);
      this.#rooms.join(meta.id, voice.id);
      this.#save({ roomId, role: 'host', linkId: link.id, metaRoom: meta.id, voiceId: voice.id, remoteVoice: null, url: null, token: null, lowered: 0, raised: this.#lastSeq(roomId), caughtUp: 1 });
    } catch (error) {
      this.#undoEnter(roomId, link.id);
      throw error;
    }
    this.#changed(roomId);
    this.#syncOutlet();
    return this.status(roomId)!;
  }

  // Volver a invitar a una sala que sigue en la mesa le da una credencial nueva: la anterior deja de valer.
  // A una que se quitó o se fue no se la vuelve a sentar: entra como una sala nueva, con otro nombre.
  invite(roomId: string, invited: Invited): { code: string; name: string } {
    const link = this.#requireHost(roomId);
    this.#syncOutlet();
    const { url, problem } = this.#outlet.state;
    if (!url) throw new RequestError(409, problem ?? 'La salida a internet todavía se está abriendo. Probá de nuevo en unos segundos.');
    const guests = this.#agents.guestsOf(link.metaRoom).filter(({ id, active }) => active && id !== link.voiceId);
    const wanted = 'name' in invited ? voiceName(invited.name) : null;
    const named = (name: string) => guests.find((guest) => guest.name.toLowerCase() === name.toLowerCase());
    // Primero el nombre entero: recortado, el de una voz con sufijo coincide con el de otra.
    const known = 'name' in invited ? (named(cleanName(invited.name)) ?? named(wanted!)) : guests.find(({ id }) => id === invited.voiceId);
    if (wanted === null && !known) throw new RequestError(404, NO_VOICE);
    const { id, name, token } = known ? { id: known.id, ...this.#agents.renewGuest(known.id) } : this.#agents.createGuest(this.#agents.freeName(wanted!), link.metaRoom);
    const code = CODE_PREFIX + Buffer.from(JSON.stringify({ v: MESA_PROTOCOL, u: url, r: link.metaRoom, t: token, a: id })).toString('base64url');
    return { code, name };
  }

  removeVoice(roomId: string, voiceId: string): MetasalaStatus {
    const link = this.#requireHost(roomId);
    if (voiceId === link.voiceId || !this.#agents.guestsOf(link.metaRoom).some(({ id }) => id === voiceId)) throw new RequestError(404, NO_VOICE);
    this.#shutOut(link.metaRoom, voiceId);
    return this.status(roomId)!;
  }

  async join(roomId: string, code: string): Promise<MetasalaStatus> {
    const { url, room, token, voice } = readCode(code);
    const reconnects = (link: Link | undefined) => link?.role === 'member' && link.metaRoom === room;
    const before = this.#link(roomId);
    if (this.#rooms.find(roomId).metasala || (before && !reconnects(before))) throw new RequestError(409, ALREADY);
    // Con el código de otra sala, lo que esta tiene pendiente saldría con el nombre de aquella.
    if (before && !before.remoteVoice) throw new RequestError(409, OLD_LINK);
    if (before && before.remoteVoice !== voice) throw new RequestError(409, OTHER_VOICE);
    if (this.#joining.has(roomId)) throw new RequestError(409, JOINING);
    const changes = this.#changes.get(roomId);
    this.#joining.add(roomId);
    try {
      await new RemoteUp(url, room, token, voice).join(AbortSignal.timeout(JOIN_TIMEOUT_MS));
    } catch (error) {
      const reason = (error as Error).message;
      // Una dirección recién creada tarda en aparecer en algunos DNS: en la prueba con túnel real fue cerca de un minuto.
      const fresh = reason === UNREACHABLE ? ' Si el código es de recién, probá de nuevo en un minuto.' : '';
      throw new RequestError(409, `No se pudo entrar a la mesa. ${reason}${fresh}`);
    } finally {
      this.#joining.delete(roomId);
    }
    // Mientras esperaba a la otra PC, la sala pudo salir de la mesa o entrar a otra: lo que vale es lo último que decidió la persona.
    if (this.#changes.get(roomId) !== changes) throw new RequestError(409, this.#link(roomId) ? ALREADY : LEFT_MEANWHILE);
    if (before) {
      this.#bridges.get(roomId)?.stop();
      this.#bridges.delete(roomId);
      this.#db.prepare('UPDATE metasala_links SET url = ?, token = ?, remote_voice = ? WHERE room_id = ?').run(url, token, voice, roomId);
      this.#run(this.#link(roomId)!);
    } else {
      const link = this.#enter(roomId);
      try {
        this.#save({ roomId, role: 'member', linkId: link.id, metaRoom: room, voiceId: null, remoteVoice: voice, url, token, lowered: 0, raised: this.#lastSeq(roomId), caughtUp: 0 });
      } catch (error) {
        this.#undoEnter(roomId, link.id);
        throw error;
      }
    }
    return this.status(roomId)!;
  }

  leave(roomId: string): void {
    const link = this.#link(roomId);
    if (!link) throw new RequestError(404, 'Esta sala no pertenece a una mesa.');
    this.#drop(link);
    this.#undoEnter(roomId, link.linkId);
  }

  #changed(roomId: string): void {
    this.#changes.set(roomId, (this.#changes.get(roomId) ?? 0) + 1);
  }

  #requireHost(roomId: string): Link {
    const link = this.#link(roomId);
    if (link?.role !== 'host') throw new RequestError(409, NOT_HOST);
    return link;
  }

  #present(roomId: string): Set<string> {
    return new Set(this.#rooms.find(roomId).participants.map(({ id }) => id));
  }

  #voices(link: Link): MetasalaStatus['voices'] {
    const present = this.#present(link.metaRoom);
    return this.#agents
      .guestsOf(link.metaRoom)
      .filter(({ id, active }) => active && id !== link.voiceId)
      .map(({ id, name }) => ({ id, name, joined: present.has(id) }));
  }

  #shutOut(metaRoom: string, voiceId: string): void {
    this.#agents.revokeGuest(voiceId);
    if (this.#present(metaRoom).has(voiceId)) this.#rooms.leave(metaRoom, voiceId, HUMAN_ID);
  }

  // Si la sala no lo deja entrar (por ejemplo, ya tiene el máximo de externos), no queda un vínculo a medias que impida reintentar.
  #enter(roomId: string): { id: string } {
    const link = this.#agents.createGuest(this.#agents.freeName(LINK_NAME), roomId, true);
    // El vínculo escribe desde adentro: nadie tiene por qué poder entrar con su credencial.
    this.#agents.revokeGuest(link.id);
    try {
      this.#rooms.join(roomId, link.id);
    } catch (error) {
      this.#agents.discardGuest(link.id);
      throw error;
    }
    return link;
  }

  #undoEnter(roomId: string, linkId: string): void {
    if (this.#present(roomId).has(linkId)) this.#rooms.leave(roomId, linkId, HUMAN_ID);
  }

  #link(roomId: string): Link | undefined {
    return this.#db.prepare(`${SELECT} WHERE room_id = ?`).get(roomId) as unknown as Link | undefined;
  }

  #lastSeq(roomId: string): number {
    return this.#rooms.eventsSince(roomId, 0).at(-1)?.seq ?? 0;
  }

  #save(link: Link): void {
    this.#db
      .prepare(
        `INSERT INTO metasala_links (room_id, role, link_id, meta_room, voice_id, remote_voice, url, token, lowered, raised, caught_up)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(link.roomId, link.role, link.linkId, link.metaRoom, link.voiceId, link.remoteVoice, link.url, link.token, link.lowered, link.raised, link.caughtUp);
    this.#run(link);
  }

  // Vale igual para «Salir» que para cuando a la sala le quitan su participante «Mesa»: nadie se queda con una credencial que ya no tiene dueño.
  #drop(link: Link): void {
    const { roomId, metaRoom } = link;
    this.#bridges.get(roomId)?.stop();
    this.#bridges.delete(roomId);
    this.#db.prepare('DELETE FROM metasala_links WHERE room_id = ?').run(roomId);
    this.#changed(roomId);
    if (link.role === 'host') {
      for (const { id } of this.#agents.guestsOf(metaRoom)) this.#shutOut(metaRoom, id);
    } else {
      // Avisarle a la otra PC es un favor: si no llega, quien creó la mesa puede quitar a esta sala desde allá.
      void new RemoteUp(link.url!, metaRoom, link.token!, link.remoteVoice)
        .leave(AbortSignal.timeout(LEAVE_TIMEOUT_MS))
        .catch(() => {});
    }
    this.#syncOutlet();
  }

  #run(link: Link): void {
    const { roomId, linkId, metaRoom } = link;
    const up = link.role === 'host' ? new LocalUp(this.#rooms, metaRoom, link.voiceId!) : new RemoteUp(link.url!, metaRoom, link.token!, link.remoteVoice);
    const bridge = new Bridge({
      rooms: this.#rooms,
      roomId,
      linkId,
      up,
      cursors: { lowered: link.lowered, raised: link.raised },
      caughtUp: link.caughtUp === 1,
      save: ({ lowered, raised }, caughtUp) =>
        this.#db.prepare('UPDATE metasala_links SET lowered = ?, raised = ?, caught_up = ? WHERE room_id = ?').run(lowered, raised, Number(caughtUp), roomId),
      onGone: () => {
        const current = this.#link(roomId);
        if (current) this.#drop(current);
      },
      ...(this.#retryMs !== undefined && { retryMs: this.#retryMs }),
    });
    this.#bridges.set(roomId, bridge);
    bridge.start();
  }

  #syncOutlet(): void {
    const hosts = this.#db.prepare(`SELECT COUNT(*) AS total FROM metasala_links WHERE role = 'host'`).get()!.total as number;
    if (hosts > 0) this.#outlet.start();
    else void this.#outlet.stop();
  }
}
