import { AskLog, normalizeAsk } from './asks.ts';
import { Attachments, type PreparedImage } from './attachments.ts';
import { roomColors } from './colors.ts';
import { ExternalActivity } from './external-activity.ts';
import { ExternalQuotas, type QuotaFreeze, type QuotaResource } from './external-quotas.ts';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { recordFormats } from '../shared/formats.ts';
import { MAX_MESSAGE_CHARS, type Ask, type BlindState, type EventType, type Participant, type Person, type RaiseRequest, type Room, type RoomEvent, type RoomRules, type RoomStatus, type Run, type TurnStep, type Via } from '../shared/types.ts';
import { HUMAN_ID, SYSTEM_ID, transaction } from './db.ts';
import { RequestError } from './errors.ts';
import { mentionedKeys, nameKey } from '../shared/names.ts';
import { blindAgents, calledBy, roundIsFull } from '../shared/recipients.ts';
import { asRecordNotice, type RecordNotice } from '../shared/recordNotice.ts';
import { recordText } from './recordText.ts';
import { ENVELOPE_BYTES, MAX_RESPONSE_BYTES, sizeOf } from './response.ts';

export type Notice = { type: 'room'; room: Room } | { type: 'event'; event: RoomEvent };
type Listener = (notice: Notice) => void;

interface Span {
  since?: number;
  upTo?: number;
}

interface BlindRound {
  readonly question: number;
  readonly agents: Map<string, BlindState>;
  dismissed: boolean;
}

// Lo que hace falta para usar el repo. Un turno lo cumple; un externo, que no tiene turnos, también.
export interface RepoAccess {
  readonly id: string | undefined;
  readonly roomId: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly blind: BlindRound | null;
  readonly open: boolean;
  readonly problem?: () => string | null;
  readonly answered: boolean;
  readonly passed: boolean;
  repoBytes: number;
  readonly repoFiles: Set<string>;
  repoEdits: number;
  readonly repoChanged: Set<string>;
}

export interface Turn {
  readonly id: string;
  readonly roomId: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly startedAt: string;
  // Último evento que el agente puede ver: lo posterior queda para su próximo turno.
  readonly frontier: number;
  readonly blind: BlindRound | null;
  open: boolean;
  answered: boolean;
  passed: boolean;
  edits: number;
  repoBytes: number;
  readonly repoFiles: Set<string>;
  repoEdits: number;
  readonly repoChanged: Set<string>;
  step: TurnStep | null;
}

export interface TurnEnd {
  note?: string;
  notice?: RecordNotice;
  error?: string;
  markRead: boolean;
  details: Record<string, unknown>;
}

export interface TurnContext {
  events: RoomEvent[];
  omittedSince: number | null;
  people: Person[];
}

export interface Page {
  events: RoomEvent[];
  nextCursor: number;
  hasMore: boolean;
}

export interface Outside {
  voice?: string;
  direct?: boolean;
  own?: boolean;
  quiet?: boolean;
}

interface NewMessage {
  roomId: string;
  author: string;
  body: string;
  clientId?: string;
  mentions?: string[];
  blind?: boolean;
  attachments?: string[];
  ask?: string;
  outside?: Outside;
}

const withAsk = <T extends { ask?: string }>(message: T): T =>
  message.ask === undefined ? message : { ...message, ask: normalizeAsk(message.ask) };

const clientIdReused = () => new RequestError(409, 'Ese client_id ya se usó con otro mensaje.', 'client_id_reused');
const CUT_NOTE = '\n\n(La app cortó este mensaje: era más largo de lo que entra en uno.)';
const CUT_MENTION = /@[\p{L}\p{N}_-]*$/u;
export const withinLimit = (body: string) =>
  body.length <= MAX_MESSAGE_CHARS
    ? body
    : body.slice(0, MAX_MESSAGE_CHARS - CUT_NOTE.length).replace(CUT_MENTION, '') + CUT_NOTE;

type PostResult = { event: RoomEvent; created: boolean };
type Rejection = { rejected: string; limitEvent: RoomEvent | null };

type TurnReply = Pick<NewMessage, 'body' | 'mentions' | 'ask'> & { images?: { repo: string; images: PreparedImage[] }; unsent?: boolean };

export interface NewEvent {
  roomId: string;
  type: EventType;
  author: string;
  body?: string;
  notice?: RecordNotice;
  clientId?: string;
  mentions?: string[];
  details?: Record<string, unknown> & { notice?: never };
}

const MAX_PROMPT_CHARS = 40_000;
const MAX_PAGE_BYTES = MAX_RESPONSE_BYTES - ENVELOPE_BYTES;

const DEFAULT_RULES: RoomRules = {
  responders: 'all',
  maxAgentMessagesPerRound: 6,
  unlimited: false,
  metasalaLiftsLimit: false,
};

const MAX_ACCEPTED_COMMANDS = 3;
const MAX_EXTERNALS = 10;

const SELECT_ROOM = `
  SELECT id, name, status, paused, rules, repo, editor, spokesperson, repo_version AS repoVersion, meta,
         (SELECT COUNT(*) FROM repo_changes WHERE room_id = rooms.id) AS pendingChanges, created_at AS createdAt,
         CASE WHEN commit_version = repo_version THEN commit_message END AS commitMessage,
         (SELECT name FROM agents WHERE id = commit_by) AS commitBy
  FROM rooms`;
export const SELECT_RUN = `
  SELECT r.id, r.repo, r.command, r.state, r.requested_by AS requestedBy, a.name AS requesterName, r.reason,
         r.repo_version AS repoVersion, r.exit_code AS exitCode, r.started_at AS startedAt
  FROM repo_runs r JOIN agents a ON a.id = r.requested_by WHERE r.room_id = ?`;
const SELECT_EVENT = `
  SELECT e.seq, e.room_id AS roomId, e.type, e.author, a.name AS authorName, e.body, e.meta, e.created_at AS createdAt
  FROM events e JOIN agents a ON a.id = e.author`;

// Cada turno ya trae el resumen de los cambios pendientes: los eventos uno por uno taparían la charla.
const FOR_AGENTS = `e.type NOT IN ('turn_start', 'turn_end', 'error', 'repo_edit', 'run_start')`;
const NOT_CALLED = 'Nadie te convocó desde el último mensaje de la persona. Esperá a que te mencionen';
const LIMIT_REACHED = 'Los agentes llegaron al tope de la ronda y la sala espera a la persona';
export const METASALA_ENTRY = 'A una mesa se entra con una credencial de invitado.';
const NO_METASALA = 'Esta sala no pertenece a una mesa.';
const NO_OPEN_RAISE = 'Esa propuesta ya no está pendiente: se mandó o se descartó.';
const NOT_SPOKESPERSON = 'No sos el vocero de esta sala: la persona no te eligió para proponer textos para la mesa. No se propuso.';
const NOT_OWN = 'Eso no es algo que esta sala haya mandado a la mesa y esté esperando volver.';
const RAISE_REQUESTS_PER_ROUND = 3;
export const MAX_RAISE_CHARS = 20_000;
const OUTSIDE_TEXT = 'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba';
// Pasar no gasta lugares de la ronda: sin este cupo, otra sala podría lanzar turnos sin fin.
const GUEST_CALLS_PER_ROUND = 3;
// Una pausa o un cambio de regla no justifican que un agente externo gaste un turno en leerlos.
const WAKES_AGENTS = `e.type IN ('message', 'join')`;

type EventRow = Omit<RoomEvent, 'mentions' | 'attachments' | 'document' | 'turn' | 'blind' | 'unsent' | 'repoFiles' | 'repoChanged' | 'called' | 'ask' | 'via' | 'metasala' | 'direct' | 'raise' | 'notice'> & { meta: string | null };

function toEvent(row: unknown): RoomEvent {
  const { meta, ...event } = row as EventRow;
  const { mentions = [], attachments = [], version, section, turnId, agent, blind, unsent, repoFiles = [], repoChanged = [], called = [], ask = null, via = null, readsRepo = false, outside, direct, request = null, edited, notice } = JSON.parse(meta ?? '{}');
  const known = asRecordNotice(event.type, notice);
  return {
    ...event,
    mentions,
    attachments,
    document: event.type === 'doc_patch' ? { version, section } : null,
    turn: turnId && agent ? { id: turnId, agentId: agent } : null,
    blind: Boolean(blind),
    unsent: Boolean(unsent),
    repoFiles,
    repoChanged,
    called,
    ask,
    via,
    readsRepo,
    metasala: outside ? { voice: outside.voice ?? event.authorName, own: outside.echoOf !== undefined, echoOf: outside.echoOf ?? null } : null,
    direct: Boolean(direct),
    raise: event.type === 'raise' ? { request, edited: Boolean(edited) } : null,
    ...(known && { notice: known }),
  };
}

const READS_REPO = `(a.adapter NOT IN ('human', 'external') OR (a.adapter = 'external' AND ra.reads_repo = 1))`;

const CALLS_AGENTS = `e.type IN ('message', 'run_end', 'repo_apply', 'repo_commit', 'notice')`;
// Los mensajes de versiones anteriores no dicen a quién convocaron: ahí valen las menciones.
const CALLED = `COALESCE(json_extract(e.meta, '$.called'), json_extract(e.meta, '$.mentions'), '[]')`;
const WOKEN = `EXISTS (SELECT 1 FROM json_each(e.meta, '$.wakes') WHERE value = :agent)`;
// Lo que se dice durante una ronda a ciegas lo avisa su final.
const WAKES = `(${WOKEN} OR (${CALLS_AGENTS} AND json_extract(e.meta, '$.duringBlind') IS NULL
  AND EXISTS (SELECT 1 FROM json_each(${CALLED}) WHERE value = :agent)))`;
// Sin cambiar el texto: al abrir la app se busca en el registro para saber si una ronda terminó.
const BLIND_END = 'Fin de la ronda a ciegas';

interface Held {
  round: number;
  // Hasta dónde llegaba el aviso: con el cursor ahí o después, el agente ya lo leyó.
  upTo: number;
  body: string;
  ask: string | null;
}

function takePage(
  rows: Iterable<unknown>,
  max: number,
  measure: (event: RoomEvent) => number,
): { events: RoomEvent[]; hasMore: boolean } {
  const events: RoomEvent[] = [];
  let size = 0;
  for (const row of rows) {
    // A los agentes no les llegan los datos del aviso, y tampoco tienen que ocupar lugar de su contexto.
    const { notice, ...event } = toEvent(row);
    size += measure(event);
    // Un evento que solo no entra igual se entrega: si no, la lectura no avanzaría nunca.
    if (events.length > 0 && size > max) return { events, hasMore: true };
    events.push(event);
  }
  return { events, hasMore: false };
}

function describeRules(before: RoomRules, after: RoomRules): string {
  const changes: string[] = [];
  if (before.responders !== after.responders) {
    changes.push(
      after.responders === 'all'
        ? 'Cada mensaje tuyo convoca a todos por turnos, aunque menciones a alguien.'
        : 'Responde solo el mencionado.',
    );
  }
  const limitBack = before.unlimited && !after.unlimited;
  if (before.unlimited !== after.unlimited) {
    const max = after.maxAgentMessagesPerRound;
    changes.push(
      after.unlimited
        ? 'Sin tope: los agentes pueden seguir sin esperarte hasta que pauses, detengas o vuelvas a poner el tope.'
        : `Volvió el tope: la sala te espera después de ${max} ${max === 1 ? 'mensaje' : 'mensajes'} de agentes.`,
    );
  }
  if (before.metasalaLiftsLimit !== after.metasalaLiftsLimit) {
    changes.push(
      after.metasalaLiftsLimit
        ? 'Con la ronda llena, los agentes igual responden a lo que baje de la mesa.'
        : 'Con la ronda llena, los agentes esperan a que escribas para responder a lo que baje de la mesa.',
    );
  }
  if (before.maxAgentMessagesPerRound !== after.maxAgentMessagesPerRound && !limitBack) {
    const later = after.unlimited ? ', para cuando vuelvas a poner el tope' : '';
    changes.push(`El máximo de mensajes de agentes antes de esperarte pasó de ${before.maxAgentMessagesPerRound} a ${after.maxAgentMessagesPerRound}${later}.`);
  }
  return changes.join(' ');
}

export function requireOpen(turn: RepoAccess): void {
  const problem = turn.problem?.();
  if (problem) throw new RequestError(409, problem);
  if (!turn.open) throw new RequestError(409, 'Tu turno ya terminó.');
}

export function requireNotBlind(turn: RepoAccess): void {
  if (turn.blind) {
    throw new RequestError(409, 'En una ronda a ciegas no se edita ni se piden corridas. Respondé con send.');
  }
}

const describeAnswered = (names: string[]) =>
  names.length === 0 ? 'No respondió nadie.' : `${names.length === 1 ? 'Respondió' : 'Respondieron'} ${recordFormats.list(names)}.`;

const externalsIn = ({ participants }: Room) => participants.filter(({ adapter }) => adapter === 'external').map(({ id }) => id);

const isBusy = ({ agents }: BlindRound) =>
  [...agents.values()].some((state) => state === 'pending' || state === 'thinking');

export class Rooms {
  readonly #db: DatabaseSync;
  readonly #workdirRoot: string;
  readonly #listeners = new Set<Listener>();
  readonly #turns = new Map<string, Turn>();
  readonly #queues = new Map<string, Set<string>>();
  readonly #blindRounds = new Map<string, BlindRound>();
  readonly #quotas = new ExternalQuotas();

  readonly #asks: AskLog;
  readonly attachments: Attachments;

  constructor(db: DatabaseSync, workdirRoot: string) {
    this.#db = db;
    this.#workdirRoot = workdirRoot;
    this.#asks = new AskLog(db);
    this.attachments = new Attachments(db);
    this.attachments.pruneUnsent();
  }

  list(): Room[] {
    const rows = this.#db.prepare(`${SELECT_ROOM} ORDER BY rowid`).all();
    return rows.map((row) => this.#toRoom(row));
  }

  // Con listedOnly, una mesa se encuentra solo por su id: su nombre no se le muestra a quien no la ve en la lista.
  find(reference: string, listedOnly = false): Room {
    const all = this.list();
    const byId = all.find((room) => room.id === reference);
    if (byId) return byId;
    const rooms = listedOnly ? all.filter(({ metasala }) => !metasala) : all;
    const byName = rooms.filter((room) => nameKey(room.name) === nameKey(reference));
    if (byName.length === 1) return byName[0]!;

    const problem = byName.length > 1 ? 'Hay varias salas con ese nombre: usá el id.' : 'No existe esa sala.';
    const options = (byName.length > 1 ? byName : rooms).map((room) => `- ${room.name} (${room.id})`);
    throw new RequestError(404, [problem, 'Salas disponibles:', ...options].join('\n'));
  }

  // El nombre puede cambiar mientras un agente lo usa: el anterior sigue llevando a su sala, nunca a otra. Cuentan
  // también las salas de las que salió: si no, al quitarlo de una, su próxima llamada caería en la otra.
  findFor(agentId: string, reference: string): Room {
    const rooms = this.list();
    const byId = rooms.find(({ id }) => id === reference);
    if (byId) return byId;
    const key = nameKey(reference);
    const named = rooms.filter(({ id, name }) =>
      this.everyone(id).some((person) => person.id === agentId) && [name, ...this.#formerNames(id)].some((known) => nameKey(known) === key));
    if (named.length === 1) return named[0]!;
    if (named.length > 1) {
      const options = named.map(({ name, id }) => `- ${name} (${id})`);
      throw new RequestError(409, ['Ese nombre es o fue de varias salas en las que entraste: usá el id.', ...options].join('\n'));
    }
    return this.find(reference, true);
  }

  workdir(roomId: string): string {
    return this.#db.prepare('SELECT workdir FROM rooms WHERE id = ?').get(roomId)!.workdir as string;
  }

  create(name: string, firstAgent?: () => string, metasala = false): Room {
    if (metasala && firstAgent) throw new RequestError(409, METASALA_ENTRY);
    const id = randomUUID();
    const workdir = join(this.#workdirRoot, id);
    mkdirSync(workdir, { recursive: true });

    let created: { room: Room; events: RoomEvent[] };
    try {
      created = transaction(this.#db, () => {
        this.#db
          .prepare('INSERT INTO rooms (id, name, rules, workdir, created_at, meta) VALUES (?, ?, ?, ?, ?, ?)')
          .run(id, name, JSON.stringify(DEFAULT_RULES), workdir, new Date().toISOString(), Number(metasala));
        const joined = [this.#addParticipant(id, HUMAN_ID)];
        if (firstAgent) joined.push(this.#addParticipant(id, firstAgent()));
        return { room: this.#requireRoom(id), events: joined };
      });
    } catch (error) {
      rmdirSync(workdir);
      throw error;
    }

    this.#publish({ type: 'room', room: created.room });
    for (const event of created.events) this.#publish({ type: 'event', event });
    return created.room;
  }

  rename(roomId: string, name: string): void {
    this.change(roomId, (room) => {
      if (room.name === name) return null;
      this.#db.prepare('UPDATE rooms SET name = ? WHERE id = ?').run(name, roomId);
      return {
        type: 'notice',
        author: HUMAN_ID,
        body: `La sala «${room.name}» ahora se llama «${name}».`,
        details: { formerName: room.name },
      };
    });
  }

  // Con createAgent, el alta y el ingreso se guardan juntos: si algo falla, no queda un agente suelto.
  join(roomId: string, agent: string | { createAgent: () => string }): void {
    const event = transaction(this.#db, () => {
      const room = this.#requireRoom(roomId);
      const agentId = typeof agent === 'string' ? agent : agent.createAgent();
      if (this.#isMember(roomId, agentId)) return null;
      this.#requireRoomFor(room, agentId);
      return this.#addParticipant(roomId, agentId);
    });
    this.#publishRoom(roomId);
    if (event) this.#publish({ type: 'event', event });
  }

  leave(roomId: string, agentId: string, by: string): void {
    const save = ({ participants }: Room): Omit<NewEvent, 'roomId'> => {
      const agent = participants.find(({ id }) => id === agentId);
      if (!agent) throw new RequestError(404, 'Ese agente no está en la sala.');
      if (agent.adapter === 'human') throw new RequestError(409, 'No podés quitarte de la sala.');
      this.#db
        .prepare('UPDATE room_agents SET present = 0, session_id = NULL WHERE room_id = ? AND agent_id = ?')
        .run(roomId, agentId);
      this.#db.prepare('UPDATE rooms SET editor = NULL WHERE id = ? AND editor = ?').run(roomId, agentId);
      this.#db.prepare('UPDATE rooms SET spokesperson = NULL WHERE id = ? AND (spokesperson = ? OR ?)').run(roomId, agentId, Number(agent.convenes === true));
      this.#db
        .prepare(`UPDATE repo_runs SET state = 'withdrawn' WHERE room_id = ? AND requested_by = ? AND state = 'pending'`)
        .run(roomId, agentId);
      return {
        type: 'leave',
        author: by,
        body: by === agentId ? `${agent.name} salió de la sala.` : `${agent.name} queda fuera de la sala.`,
        details: { agent: agentId },
      };
    };
    this.change(roomId, save, () => {
      this.queue(roomId).delete(agentId);
      const agents = this.#blindRounds.get(roomId)?.agents;
      const state = agents?.get(agentId);
      if (state === 'pending' || state === 'failed') agents!.set(agentId, 'skipped');
    });
    this.#external.forget(roomId, agentId);
  }

  closeAsks(roomId: string, seqs: number[]): void {
    this.change(roomId, ({ asks, participants }) => {
      const closed = asks.filter(({ seq }) => seqs.includes(seq));
      if (closed.length === 0) return null;
      const names = recordFormats.list(closed.map(({ agentId }) => participants.find(({ id }) => id === agentId)!.name));
      const body = closed.length === 1 ? `El pedido de ${names} está listo.` : `Los pedidos de ${names} están listos.`;
      return { type: 'ask_done', author: HUMAN_ID, body, details: { closes: closed.map(({ seq }) => seq) } };
    });
  }

  withdrawAsk(roomId: string, agentId: string, seq: number): void {
    if (!this.#asks.wasOpenedBy(roomId, agentId, seq)) {
      throw new RequestError(404, 'Ese seq no es de un pedido tuyo en esta sala. Tu pedido abierto, si tenés uno, figura en open_ask.');
    }
    this.change(roomId, ({ asks, participants }) => {
      if (!asks.some((ask) => ask.seq === seq)) return null;
      const { name } = participants.find(({ id }) => id === agentId)!;
      return { type: 'ask_done', author: agentId, body: `${name} retiró su pedido.`, details: { closes: [seq] } };
    });
  }

  withdrawAskInTurn(turn: Turn, seq: number): void {
    requireOpen(turn);
    this.withdrawAsk(turn.roomId, turn.agentId, seq);
  }

  askForTurn({ roomId, agentId, frontier }: Turn): Ask | null {
    return this.#askOf(roomId, agentId, frontier);
  }

  askForExternal(roomId: string, agentId: string): Ask | null {
    return this.#askOf(roomId, agentId, this.#visibleTo(roomId));
  }

  #askOf(roomId: string, agentId: string, upTo: number): Ask | null {
    return this.#asks.open(roomId, upTo).find((ask) => ask.agentId === agentId) ?? null;
  }

  everyone(roomId: string): Person[] {
    return this.#db
      .prepare(
        `SELECT a.id, a.name, a.adapter, a.guest_room AS guestRoom FROM room_agents ra JOIN agents a ON a.id = ra.agent_id
         WHERE ra.room_id = ?`,
      )
      .all(roomId)
      .map(({ guestRoom, ...person }) => ({ ...person, ...(guestRoom !== null && { guest: true }) })) as unknown as Person[];
  }

  requireMember(roomId: string, agentId: string): void {
    if (this.#isMember(roomId, agentId)) return;
    const left = this.everyone(roomId).some(({ id }) => id === agentId);
    throw new RequestError(
      403,
      left
        ? 'Ya no estás en esa sala. Dejá de escuchar y avisale a la persona. Volvé a entrar solo si te lo pide.'
        : 'Todavía no entraste a esa sala. Usá room_join primero.',
    );
  }

  // En memoria: al reiniciar, a lo sumo se repite un aviso.
  readonly #external = new ExternalActivity((roomId) => this.#publishRoom(roomId));
  // La ronda invalida ediciones tardías; los cupos viven aparte.
  readonly #repoUse = new Map<string, { round: number; access: RepoAccess }>();
  // Hasta dónde tiene que llegar wait cuando lo que despertó a un agente no entró en una sola respuesta.
  readonly #unfinished = new Map<string, number>();
  readonly #held = new Map<string, Held>();

  postMessage(sent: NewMessage): PostResult {
    const message = withAsk(sent);
    const round = message.author === HUMAN_ID ? this.#blindRounds.get(message.roomId) : undefined;
    const started = { blind: null as BlindRound | null, closing: null as RoomEvent | null, newRound: false };
    const result = transaction(this.#db, (): PostResult | Rejection => {
      const room = this.#requireRoom(message.roomId);
      const previous = message.clientId && this.#findByClientId(message, message.clientId);
      if (previous) {
        const sameImages = String(previous.attachments.map(({ id }) => id)) === String(message.attachments ?? []);
        const { voice, own, direct } = message.outside ?? {};
        const sameOrigin =
          (previous.metasala?.voice ?? undefined) === (voice ?? (own ? previous.authorName : undefined))
          && Boolean(previous.metasala?.own) === Boolean(own)
          && (own || previous.direct === Boolean(direct));
        if (previous.type !== 'message' || previous.body !== message.body || previous.blind !== Boolean(message.blind) || previous.ask !== (message.ask ?? null) || !sameImages || !sameOrigin) {
          throw clientIdReused();
        }
        return { event: previous, created: false };
      }
      if (room.metasala && message.author === HUMAN_ID) {
        throw new RequestError(409, 'En una mesa no se escribe: se le habla desde la sala que pertenece a ella.');
      }
      const rejection = message.author !== HUMAN_ID && this.#rejectAgent(room, message.author);
      if (rejection) return rejection;
      const ids = message.attachments ?? [];
      const attached = this.attachments.claim(room.id, message.author, ids);
      const sender = room.participants.find(({ id }) => id === message.author);
      const fromGuest = sender?.guest === true;
      const claimed = fromGuest ? message.outside : undefined;
      if ((claimed?.voice !== undefined || claimed?.own || claimed?.quiet) && !sender?.convenes) {
        throw new RequestError(409, 'Solo el participante que representa a la mesa puede decir de qué sala viene un mensaje.');
      }
      // Que algo es el eco de lo propio no se le cree al que lo dice: tiene que ser, palabra por palabra, algo que esta sala mandó y todavía no volvió.
      const echoed = claimed?.own ? this.#pendingRaise(room, message.body) : undefined;
      if (claimed?.own && !echoed) throw new RequestError(409, NOT_OWN, 'not_own');
      const fromAbove = claimed?.voice !== undefined || echoed !== undefined;
      const outside = fromAbove ? { ...(claimed?.voice !== undefined && { voice: claimed.voice }), ...(echoed && { echoOf: echoed.seq }) } : undefined;
      const direct = echoed ? echoed.raise!.request === null : Boolean(claimed?.direct);
      // Lo que llega de otra sala entra como texto: una mención suya no señala a nadie.
      const mentions = fromGuest ? [] : this.#resolveMentions(room.participants, message);
      if (message.author === HUMAN_ID && (room.status === 'limit' || room.status === 'stopped')) {
        this.#setStatus(room.id, room.turn ? 'running' : 'idle');
      }
      // La cola que esperaba en el tope es de la ronda anterior: el mensaje de la persona convoca de nuevo.
      started.newRound = message.author === HUMAN_ID && room.status === 'limit';
      const convened = message.blind ? this.#convene(started.newRound ? { ...room, queue: [] } : room, mentions) : null;
      const duringBlind = round !== undefined && isBusy(round);
      if (round && !duringBlind) started.closing = this.#insertBlindEnd(room, round, convened !== null);
      const isGuest = (id: string) => room.participants.some((participant) => participant.id === id && participant.guest);
      const reached = calledBy(room, { author: message.author, mentions, blind: convened !== null });
      // Lo que baja de la mesa es para esta sala y no para otro invitado. El eco de lo propio no le da la palabra a nadie.
      const everyone = echoed || claimed?.quiet ? [] : sender?.convenes ? reached.filter((id) => !isGuest(id)) : reached;
      const givesFloor = fromGuest && everyone.some((id) => !isGuest(id));
      const spent = givesFloor && this.#guestCallsInRound(room.id) >= GUEST_CALLS_PER_ROUND;
      const called = spent ? everyone.filter(isGuest) : everyone;
      // No abre una ronda: los cupos, el freno a las modificaciones y las convocatorias de otra sala siguen contando desde la persona.
      if (givesFloor && !spent && room.rules.metasalaLiftsLimit && room.status === 'limit') {
        this.#setStatus(room.id, room.turn ? 'running' : 'idle');
      }
      const wakes = started.newRound && !convened ? this.#freedByNewRound(room, called) : [];
      const event = this.#insertEvent({
        ...message,
        mentions,
        type: 'message',
        details: {
          ...(convened && { blind: true }),
          ...(duringBlind && { duringBlind }),
          called,
          ...(givesFloor && !spent && { guestCall: true }),
          ...(outside && { outside }),
          ...(direct && { direct: true }),
          ...(wakes.length > 0 && { wakes }),
          ...(message.ask && { ask: message.ask }),
          ...(attached.length > 0 && { attachments: attached }),
        },
      });
      this.attachments.attach(ids, event.seq);
      if (convened) {
        const agents = new Map(convened.map((id): [string, BlindState] => [id, 'pending']));
        started.blind = { question: event.seq, agents, dismissed: false };
      }
      return { event, created: true };
    });

    // El rechazo se lanza recién acá: dentro de la transacción desharía el paso a 'limit'.
    if ('rejected' in result) {
      if (result.limitEvent) this.#publishChange(result.limitEvent);
      throw new RequestError(409, result.rejected);
    }
    if (result.created) {
      if (message.author === HUMAN_ID) this.#quotas.reset(message.roomId);
      if (started.newRound) this.queue(message.roomId).clear();
      if (started.closing) this.#blindRounds.delete(message.roomId);
      else if (round) round.dismissed = true;
      if (started.blind) this.#blindRounds.set(message.roomId, started.blind);
      if (started.closing) this.#publish({ type: 'event', event: started.closing });
      this.#publishChange(result.event);
    }
    return result;
  }

  #convene({ id, turn, queue, run, rules, participants }: Room, mentions: string[]): string[] {
    const round = this.#blindRounds.get(id);
    if (round && isBusy(round)) throw new RequestError(409, 'Ya hay una ronda a ciegas en curso.');
    if (turn || queue.length > 0) {
      throw new RequestError(409, 'Para empezar una ronda a ciegas, esperá a que terminen los turnos o detené la sala.');
    }
    if (run?.state === 'running') {
      throw new RequestError(409, 'Para empezar una ronda a ciegas, esperá a que termine la corrida.');
    }
    const convened = blindAgents(participants, mentions);
    if (convened.length < 2) {
      throw new RequestError(
        409,
        'Una ronda a ciegas necesita al menos dos agentes que lance la app y no estén en silencio. Mencionalos, o no menciones a nadie para convocar a todos.',
      );
    }
    if (!rules.unlimited && convened.length > rules.maxAgentMessagesPerRound) {
      throw new RequestError(
        409,
        `El tope por ronda es ${rules.maxAgentMessagesPerRound} y convocaste a ${convened.length} agentes. Subilo en las reglas de la sala.`,
      );
    }
    return convened;
  }

  #insertBlindEnd({ id, participants }: Room, { question, agents }: BlindRound, startsAnother = false): RoomEvent {
    const left = this.everyone(id).filter((person) => !participants.some(({ id }) => id === person.id));
    const namesOf = (answered: boolean) =>
      [...participants, ...left]
        .filter((participant) => agents.has(participant.id) && (agents.get(participant.id) === 'answered') === answered)
        .map(({ name }) => name);
    const answered = namesOf(true);
    const silent = namesOf(false);
    const missing = answered.length > 0 && silent.length > 0 ? ` Sin respuesta: ${recordFormats.list(silent)}.` : '';
    return this.#insertEvent({
      roomId: id,
      type: 'notice',
      author: SYSTEM_ID,
      body: `${BLIND_END}. ${describeAnswered(answered)}${missing}`,
      details: { wakes: this.#wokenByBlindEnd(id, question, startsAnother) },
    });
  }

  nextBlind(roomId: string): string | undefined {
    const agents = this.#blindRounds.get(roomId)?.agents ?? [];
    return [...agents].find(([, state]) => state === 'pending')?.[0];
  }

  settleBlindRound(roomId: string): void {
    const round = this.#blindRounds.get(roomId);
    if (!round || isBusy(round)) return;
    const canRetry = [...round.agents.values()].includes('failed');
    if (canRetry && !round.dismissed) return;
    const event = transaction(this.#db, () => this.#insertBlindEnd(this.#requireRoom(roomId), round));
    this.#blindRounds.delete(roomId);
    this.#publishChange(event);
  }

  requireNoBlindRound(roomId: string): void {
    if (this.#blindRounds.has(roomId)) {
      throw new RequestError(409, 'Primero tiene que terminar la ronda a ciegas.');
    }
  }

  #rejectAgent(room: Room, agentId: string): Rejection | null {
    const free = room.rules.unlimited ? Infinity : room.rules.maxAgentMessagesPerRound - room.roundMessages;
    const blocked = this.blockedReason(room, agentId);
    if (blocked) return { rejected: `${blocked}: no se publicó. Podés seguir leyendo.`, limitEvent: this.#recordLimit(room, blocked) };
    if (room.participants.some(({ id, guest }) => id === agentId && guest)) return null;
    const turn = this.#turns.get(room.id);
    if (free === 1 && turn?.open && !turn.answered && !turn.passed) {
      return {
        rejected: `El último lugar de la ronda es de ${turn.agentName}, que está pensando: no se publicó.`,
        limitEvent: null,
      };
    }
    return null;
  }

  // Editar no gasta lugares, pero si el tope lo impide también se registra: la persona ve que la sala la espera y, al levantarlo, el agente se entera.
  noteLimit(roomId: string, agentId: string, requireAccess: () => void = () => {}): void {
    const event = transaction(this.#db, () => {
      // En la misma transacción: quien perdió la credencial mientras tanto no deja anotado el tope.
      requireAccess();
      const room = this.#requireRoom(roomId);
      return this.#recordLimit(room, this.blockedReason(room, agentId));
    });
    if (event) this.#publishChange(event);
  }

  noteRepoLimit(roomId: string, agentId: string, requireAccess: () => void = () => {}): void {
    if (this.#requireRoom(roomId).editor === agentId) this.noteLimit(roomId, agentId, requireAccess);
  }

  #recordLimit(room: Room, blocked: string | null): RoomEvent | null {
    return blocked === LIMIT_REACHED && room.status !== 'limit' ? this.#enterLimit(room) : null;
  }

  blockedReason(room: Room, agentId: string, inBlind = this.#blindRounds.has(room.id)): string | null {
    if (room.paused) return 'La sala está en pausa';
    const participant = room.participants.find(({ id }) => id === agentId);
    if (participant?.muted) return 'Estás en silencio en esta sala';
    if (room.status === 'stopped') return 'La sala está detenida hasta que escriba la persona';
    // Un invitado no es un agente: no espera que lo convoquen ni gasta lugares de la ronda.
    if (participant?.guest) return inBlind ? 'Hay una ronda a ciegas en curso' : null;
    if (inBlind) return 'Hay una ronda a ciegas en curso';
    if (!this.#mayAnswer(room.id, agentId, { upTo: Number.MAX_SAFE_INTEGER })) return NOT_CALLED;
    return room.status === 'limit' || roundIsFull(room) ? LIMIT_REACHED : null;
  }

  // Va al registro para que una espera se entere aunque la app se reinicie o lo vuelvan a frenar.
  #freed(roomId: string, inBlind = this.#blindRounds.has(roomId)): string[] {
    const room = this.#requireRoom(roomId);
    return externalsIn(room).filter((agentId) => {
      const reason = this.blockedReason(room, agentId, inBlind);
      // Con la ronda llena también conviene que lo intente: recién ahí queda registrado el tope, y levantarlo le avisa.
      return reason === null || (reason === LIMIT_REACHED && room.status !== 'limit');
    });
  }

  // Levantar el tope hablándole a uno también destraba a los que ya tenían una respuesta pendiente.
  #freedByNewRound(room: Room, called: string[]): string[] {
    return externalsIn(room).filter(
      (agentId) =>
        !called.includes(agentId)
        && this.blockedReason(room, agentId) === LIMIT_REACHED
        && this.#owesReply(room.id, agentId, { moved: Number.MAX_SAFE_INTEGER }),
    );
  }

  // Todavía no lo pudo leer: se entera cuando la ronda termina, aunque otra cosa lo frene.
  #calledInBlind(room: Room, question: number): string[] {
    return externalsIn(room).filter((agentId) => this.#mayAnswer(room.id, agentId, { since: question, upTo: Number.MAX_SAFE_INTEGER }));
  }

  #wokenByBlindEnd(roomId: string, question: number, startsAnother = false): string[] {
    return [...new Set([...this.#freed(roomId, startsAnother), ...this.#calledInBlind(this.#requireRoom(roomId), question)])];
  }

  queue(roomId: string): Set<string> {
    const queue = this.#queues.get(roomId) ?? new Set();
    this.#queues.set(roomId, queue);
    return queue;
  }

  startTurn(roomId: string, agentId: string): Turn {
    const id = randomUUID();
    const blind = this.#blindRounds.get(roomId) ?? null;
    const { turn, event } = transaction(this.#db, () => {
      const room = this.#requireRoom(roomId);
      const agent = room.participants.find((participant) => participant.id === agentId);
      if (!agent || room.turn) throw new Error('El turno no se puede iniciar.');
      const last = this.#db.prepare('SELECT MAX(seq) AS seq FROM events WHERE room_id = ?').get(roomId);
      const event = this.#insertEvent({
        roomId,
        type: 'turn_start',
        author: SYSTEM_ID,
        details: { turnId: id, agent: agentId },
      });
      this.#setStatus(roomId, 'running');
      this.#setAgentState(roomId, agentId, 'thinking');
      const turn: Turn = {
        id,
        roomId,
        agentId,
        agentName: agent.name,
        startedAt: event.createdAt,
        frontier: blind?.question ?? (last!.seq as number),
        blind,
        open: true,
        answered: false,
        passed: false,
        edits: 0,
        repoBytes: 0,
        repoFiles: new Set(),
        repoEdits: 0,
        repoChanged: new Set(),
        step: null,
      };
      return { turn, event };
    });
    this.#turns.set(roomId, turn);
    blind?.agents.set(agentId, 'thinking');
    this.#publishRoom(roomId);
    this.#publish({ type: 'event', event });
    return turn;
  }

  answerTurn(turn: Turn, sent: TurnReply): RoomEvent {
    const reply = withAsk(sent);
    const { event, created } = transaction(this.#db, () => {
      requireOpen(turn);
      const message: NewMessage = { ...reply, roomId: turn.roomId, author: turn.agentId, clientId: turn.id };
      const body = withinLimit(reply.body);
      const images = reply.images?.images ?? [];
      const previous = this.#findByClientId(message, turn.id);
      if (previous) {
        const hashes = this.attachments.hashesOf(previous.attachments.map(({ id }) => id));
        const sameImages = String(hashes) === String(images.map(({ sha256 }) => sha256));
        if (previous.body === body && previous.ask === (reply.ask ?? null) && sameImages) return { event: previous, created: false };
        throw new RequestError(409, 'Ya respondiste en este turno. Terminá sin agregar nada.');
      }
      if (turn.passed) throw new RequestError(409, 'Ya pasaste en este turno. Terminá sin agregar nada.');
      const room = this.#requireRoom(turn.roomId);
      // Las imágenes se leyeron antes, con esperas: la persona pudo cambiar el repo o quitar al agente mientras tanto.
      if (reply.images) {
        if (room.repo !== reply.images.repo) throw new RequestError(409, 'El repo de la sala cambió mientras leías las imágenes: no se publicó.');
        if (!this.#isMember(room.id, turn.agentId)) throw new RequestError(409, 'Ya no estás en esa sala: no se publicó.');
      }
      // Con el texto entero: las menciones que quedan después del corte también dan la palabra.
      const mentions = this.#resolveMentions(room.participants, message);
      const called = calledBy(room, { author: turn.agentId, mentions, blind: turn.blind !== null });
      const attachments = images.map(({ id, mime, bytes }) => ({ id, mime, bytes }));
      const details = {
        turnId: turn.id,
        blind: turn.blind?.question,
        called,
        ...(reply.ask && { ask: reply.ask }),
        ...(attachments.length > 0 && { attachments }),
        ...(reply.unsent && { unsent: true }),
      };
      const event = this.#insertEvent({ ...message, body, mentions, type: 'message', details });
      if (images.length > 0) this.attachments.saveSent(room.id, turn.agentId, images, event.seq);
      this.#markRead(turn);
      return { event, created: true };
    });
    turn.answered = true;
    if (created) {
      const images = reply.images?.images ?? [];
      if (images.length > 0) this.attachments.chargeUpload(turn.agentId, images.reduce((sum, { bytes }) => sum + bytes, 0));
      this.#publishChange(event);
    }
    return event;
  }

  isFirstReply({ roomId, author, seq }: RoomEvent): boolean {
    return (
      this.#db
        .prepare(
          `SELECT 1 FROM events e, json_each(e.meta, '$.mentions') AS m
           WHERE m.value = :author
             AND e.seq = (SELECT MAX(seq) FROM events
                          WHERE room_id = :room AND type = 'message' AND author = :human AND seq < :seq)
             AND NOT EXISTS (SELECT 1 FROM events r
                             WHERE r.room_id = :room AND r.type = 'message' AND r.author = :author
                               AND r.seq > e.seq AND r.seq < :seq)`,
        )
        .get({ room: roomId, author, seq, human: HUMAN_ID }) !== undefined
    );
  }

  wasMentioned({ roomId, agentId, frontier }: Turn): boolean {
    return (
      this.#db
        .prepare(
          `SELECT 1 FROM events e, json_each(e.meta, '$.mentions') AS m
           WHERE e.room_id = :room AND e.type = 'message' AND e.seq <= :frontier AND m.value = :agent
             AND e.seq >= (SELECT COALESCE(MAX(seq), 0) FROM events
                           WHERE room_id = :room AND type = 'message' AND author = :human AND seq <= :frontier)
           LIMIT 1`,
        )
        .get({ room: roomId, frontier, agent: agentId, human: HUMAN_ID }) !== undefined
    );
  }

  // Para un externo, que no tiene turnos, no hace nada.
  noteStep({ id, roomId }: Pick<RepoAccess, 'id' | 'roomId'>, step: TurnStep): void {
    const turn = this.#turns.get(roomId);
    if (!turn?.open || turn.id !== id) return;
    turn.step = step;
    this.#publishRoom(roomId);
  }

  passTurn(turn: Turn): void {
    requireOpen(turn);
    if (turn.answered) throw new RequestError(409, 'Ya respondiste en este turno. Terminá sin agregar nada.');
    this.#markRead(turn);
    turn.passed = true;
  }

  finishTurn(turn: Turn, end: TurnEnd): void {
    turn.open = false;
    if (turn.blind) {
      const agent = this.find(turn.roomId).participants.find(({ id }) => id === turn.agentId);
      const unanswered = end.error && agent && !agent.muted ? 'failed' : 'skipped';
      turn.blind.agents.set(turn.agentId, turn.answered ? 'answered' : unanswered);
    }
    const events = transaction(this.#db, () => {
      const system = { roomId: turn.roomId, author: SYSTEM_ID };
      const reference = { turnId: turn.id, agent: turn.agentId, ...(turn.blind && { blind: true }) };
      const events = end.error
        ? [this.#insertEvent({ ...system, type: 'error', body: end.error, details: reference })]
        : [];
      events.push(
        this.#insertEvent({
          ...system,
          type: 'turn_end',
          ...(end.note && { body: end.note }),
          ...(end.notice && { notice: end.notice }),
          details: { ...reference, ...end.details },
        }),
      );
      if (end.markRead) this.#markRead(turn);
      if (this.#requireRoom(turn.roomId).status === 'running') this.#setStatus(turn.roomId, 'idle');
      this.#setAgentState(turn.roomId, turn.agentId, 'waiting');
      return events;
    });
    this.#turns.delete(turn.roomId);
    for (const event of events) this.#publish({ type: 'event', event });
    this.#publishRoom(turn.roomId);
  }

  closeLostTurns(): void {
    const lost = this.#db
      .prepare(
        `SELECT ra.room_id AS roomId, ra.agent_id AS agentId, a.name FROM room_agents ra
         JOIN agents a ON a.id = ra.agent_id WHERE ra.state = 'thinking'`,
      )
      .all() as { roomId: string; agentId: string; name: string }[];
    transaction(this.#db, () => {
      for (const { roomId, agentId, name } of lost) {
        this.#insertEvent({
          roomId,
          type: 'turn_end',
          author: SYSTEM_ID,
          body: `El turno de ${name} se interrumpió porque la app se cerró.`,
          details: { agent: agentId, outcome: 'lost' },
        });
        this.#setAgentState(roomId, agentId, 'waiting');
        if (this.#requireRoom(roomId).status === 'running') this.#setStatus(roomId, 'idle');
      }
    });
  }

  closeLostBlindRounds(): void {
    const lost = this.#db
      .prepare(
        `SELECT q.room_id AS roomId, q.seq AS question FROM events q
         WHERE q.type = 'message' AND q.author = :human AND json_extract(q.meta, '$.blind') AND NOT EXISTS (
           SELECT 1 FROM events e WHERE e.room_id = q.room_id AND e.seq > q.seq AND (
             e.type = 'stop'
             OR (e.type = 'notice' AND e.body LIKE '${BLIND_END}%')
             -- Las versiones anteriores no anotaban este cierre: si la persona siguió la charla, ya quedó atrás.
             OR (e.type = 'message' AND e.author = :human AND json_extract(e.meta, '$.duringBlind') IS NULL)
           )
         )`,
      )
      .all({ human: HUMAN_ID }) as { roomId: string; question: number }[];
    const answersTo = this.#db.prepare(
      `SELECT DISTINCT a.name FROM events e JOIN agents a ON a.id = e.author
       WHERE e.room_id = ? AND e.type = 'message' AND e.author <> ? AND json_extract(e.meta, '$.blind') = ?`,
    );
    transaction(this.#db, () => {
      for (const { roomId, question } of lost) {
        const answered = answersTo.all(roomId, HUMAN_ID, question).map(({ name }) => name as string);
        this.#insertEvent({
          roomId,
          type: 'notice',
          author: SYSTEM_ID,
          body: `${BLIND_END} porque la app se cerró. ${describeAnswered(answered)}`,
          details: { wakes: this.#wokenByBlindEnd(roomId, question) },
        });
      }
    });
  }

  setPaused(roomId: string, paused: boolean): void {
    this.change(roomId, (room) => {
      if (room.paused === paused) return null;
      this.#db.prepare('UPDATE rooms SET paused = ? WHERE id = ?').run(Number(paused), roomId);
      return paused
        ? { type: 'pause', author: HUMAN_ID, body: 'Sala en pausa.' }
        : { type: 'resume', author: HUMAN_ID, body: 'Fin de la pausa.', details: { wakes: this.#freed(roomId) } };
    });
  }

  stop(roomId: string): void {
    const round = this.#blindRounds.get(roomId);
    this.#blindRounds.delete(roomId);
    this.change(roomId, (room) => {
      if (room.status === 'stopped') return null;
      this.#setStatus(roomId, 'stopped');
      const details = round && { wakes: this.#calledInBlind(room, round.question) };
      return { type: 'stop', author: HUMAN_ID, body: 'Sala detenida.', details };
    });
  }

  retryTurn(roomId: string, turnId: string): void {
    let convene = () => {};
    const retry = (room: Room): Omit<NewEvent, 'roomId'> | null => {
      const failed = this.#db
        .prepare(
          `SELECT seq, json_extract(meta, '$.agent') AS agentId, json_extract(meta, '$.blind') AS blind FROM events
           WHERE room_id = ? AND type = 'error' AND json_extract(meta, '$.turnId') = ?`,
        )
        .get(roomId, turnId) as { seq: number; agentId: string; blind: number | null } | undefined;
      const agent = room.participants.find(({ id }) => id === failed?.agentId);
      if (!failed || !agent) throw new RequestError(404, 'Ese turno no se puede reintentar.');
      if (room.queue.includes(agent.id) || this.#startedAfter(roomId, agent.id, failed.seq)) return null;
      if (agent.muted) throw new RequestError(409, `${agent.name} está en silencio.`);
      if (room.status === 'stopped') throw new RequestError(409, 'La sala está frenada. Escribí algo para que sigan.');
      if (room.status === 'limit') {
        throw new RequestError(409, 'La sala llegó al tope. Escribí algo, o subí o quitá el tope en las reglas.');
      }
      if (failed.blind) {
        const round = this.#blindRounds.get(roomId);
        if (round?.agents.get(agent.id) !== 'failed') {
          throw new RequestError(409, `La ronda a ciegas ya terminó. Mencioná a ${agent.name} para que responda viendo las demás respuestas.`);
        }
        convene = () => void round.agents.set(agent.id, 'pending');
      }
      return {
        type: 'retry',
        author: HUMAN_ID,
        body: `Reintento del turno de ${agent.name}.`,
        details: { turnId, agent: agent.id, ...(failed.blind && { blind: true }) },
      };
    };
    this.change(roomId, retry, () => convene());
  }

  #startedAfter(roomId: string, agentId: string, seq: number): boolean {
    return (
      this.#db
        .prepare(
          `SELECT 1 FROM events
           WHERE room_id = ? AND seq > ? AND type = 'turn_start' AND json_extract(meta, '$.agent') = ?`,
        )
        .get(roomId, seq, agentId) !== undefined
    );
  }

  reachLimit(roomId: string): void {
    const event = transaction(this.#db, () => this.#enterLimit(this.#requireRoom(roomId)));
    this.#publishChange(event);
  }

  setMuted(roomId: string, agentId: string, muted: boolean): void {
    const save = ({ participants }: Room): Omit<NewEvent, 'roomId'> | null => {
      const agent = participants.find(({ id, adapter }) => id === agentId && adapter !== 'human');
      if (!agent) throw new RequestError(404, 'Ese agente no está en la sala.');
      if (agent.muted === muted) return null;
      this.#db
        .prepare('UPDATE room_agents SET muted = ? WHERE room_id = ? AND agent_id = ?')
        .run(Number(muted), roomId, agentId);
      return muted
        ? { type: 'mute', author: HUMAN_ID, body: `${agent.name} queda en silencio.`, details: { agent: agentId } }
        : { type: 'unmute', author: HUMAN_ID, body: `${agent.name} puede volver a hablar.`, details: { agent: agentId, wakes: this.#freed(roomId).filter((id) => id === agentId) } };
    };
    this.change(roomId, save, () => {
      if (muted) this.queue(roomId).delete(agentId);
      const agents = this.#blindRounds.get(roomId)?.agents;
      const state = agents?.get(agentId);
      if (muted && (state === 'pending' || state === 'failed')) agents!.set(agentId, 'skipped');
    });
  }

  setRole(roomId: string, agentId: string, role: string | null): void {
    this.change(roomId, ({ participants }) => {
      const agent = participants.find(({ id, adapter }) => id === agentId && adapter !== 'human');
      if (!agent) throw new RequestError(404, 'Ese agente no está en la sala.');
      if (agent.role === role) return null;
      this.#db.prepare('UPDATE room_agents SET role = ? WHERE room_id = ? AND agent_id = ?').run(role, roomId, agentId);
      return {
        type: 'role',
        author: HUMAN_ID,
        body: role ? `Rol de ${agent.name}: ${role}` : `${agent.name} queda sin rol.`,
      };
    });
  }

  setRules(roomId: string, changes: Partial<RoomRules>, via: Via = 'unknown'): void {
    this.change(roomId, (room) => {
      const rules = { ...room.rules, ...changes };
      const body = describeRules(room.rules, rules);
      if (!body) return null;
      // Tras reiniciar con tope, puede no haberse consultado todavía el cupo del
      // documento. Inicializarlo antes del cambio conserva lo gastado al activarlo.
      if (!room.rules.unlimited && rules.unlimited) {
        const external = this.#db.prepare(`SELECT ra.agent_id AS id, ra.muted FROM room_agents ra
          JOIN agents a ON a.id = ra.agent_id WHERE ra.room_id = ? AND a.adapter = 'external'`).all(roomId);
        for (const { id, muted } of external) {
          this.#quotas.prepare(roomId, id as string, 'doc_edit', 0, this.#quotaFreeze(room, Boolean(muted)), Math.max(0, 10 - this.editsInRound(roomId, id as string)));
        }
      }
      this.#db.prepare('UPDATE rooms SET rules = ? WHERE id = ?').run(JSON.stringify(rules), roomId);
      const { roundMessages } = room;
      const lifted = room.status === 'limit' && !roundIsFull({ rules, roundMessages });
      if (!lifted) {
        const capped = roundIsFull({ rules, roundMessages }) && !roundIsFull({ rules: room.rules, roundMessages });
        const after = this.#blindRounds.has(roomId) ? 'cuando termine la ronda a ciegas, el próximo' : 'el próximo';
        const note = capped ? ` Esta ronda ya llegó a ese número: ${after} agente espera a que escribas.` : '';
        return { type: 'rules', author: HUMAN_ID, body: `${body}${note}`, details: { via } };
      }
      this.#setStatus(roomId, room.turn ? 'running' : 'idle');
      const next = room.paused ? 'Cuando reanudes, la sala sigue.' : 'La sala ya no espera que escribas.';
      return { type: 'rules', author: HUMAN_ID, body: `${body} ${next}`, details: { via, wakes: this.#freed(roomId) } };
    });
  }

  setRepo(roomId: string, repo: string | null): void {
    this.change(roomId, (room) => {
      if (room.repo === repo) return null;
      this.requireNoChanges(room);
      this.#db
        .prepare(`UPDATE rooms SET repo = ?, editor = NULL, repo_version = repo_version + 1 WHERE id = ?`)
        .run(repo, roomId);
      this.#db.prepare(`UPDATE repo_runs SET state = 'withdrawn' WHERE room_id = ? AND state = 'pending'`).run(roomId);
      // Una sesión empezada conserva las instrucciones y el contenido del repo anterior.
      this.#db.prepare('UPDATE room_agents SET session_id = NULL WHERE room_id = ?').run(roomId);
      return {
        type: 'repo',
        author: HUMAN_ID,
        body: repo ? `Los agentes pueden leer el repo ${repo}. A los que se conectaron por su cuenta les podés quitar la lectura.` : 'Los agentes ya no pueden leer el repo.',
      };
    });
  }

  setEditor(roomId: string, agentId: string | null): void {
    this.change(roomId, (room) => {
      if (room.editor === agentId) return null;
      if (!room.repo) throw new RequestError(409, 'Primero asociá un repo.');
      if (room.participants.some(({ id, guest }) => id === agentId && guest)) {
        throw new RequestError(400, 'Un invitado de otra sala no puede editar el repo.');
      }
      this.#db.prepare('UPDATE rooms SET editor = ? WHERE id = ?').run(agentId, roomId);
      for (const id of [room.editor, agentId]) if (id) this.saveSession(roomId, id, null);
      const name = room.participants.find(({ id }) => id === agentId)?.name;
      return {
        type: 'repo',
        author: HUMAN_ID,
        body: name
          ? `${name} puede editar una copia del repo. Nada llega a tu carpeta hasta que lo apliques.`
          : 'Ningún agente puede editar el repo: quedó en solo lectura.',
      };
    });
  }

  setReadsRepo(roomId: string, agentId: string, allowed: boolean): void {
    this.change(roomId, (room) => {
      const agent = room.participants.find(({ id }) => id === agentId);
      if (!agent) throw new RequestError(404, 'Ese agente no está en la sala.');
      if (agent.guest) throw new RequestError(400, 'Un invitado de otra sala no lee el repo.');
      if (agent.adapter !== 'external') throw new RequestError(400, 'Los agentes que lanza la app ya pueden leer el repo.');
      if (!room.repo) throw new RequestError(409, 'Primero asociá un repo.');
      if (room.editor === agentId) throw new RequestError(409, 'Está editando el repo. Primero elegí a otro editor.');
      if (agent.readsRepo === allowed) return null;
      this.#db
        .prepare('UPDATE room_agents SET reads_repo = ? WHERE room_id = ? AND agent_id = ?')
        .run(Number(allowed), roomId, agentId);
      return {
        type: 'repo',
        author: HUMAN_ID,
        body: allowed ? `${agent.name} puede leer el repo.` : `${agent.name} ya no puede leer el repo.`,
      };
    });
  }

  // Los permisos se miran en cada uso: la persona puede quitarlos en cualquier momento.
  repoAccess(roomId: string, agentId: string, use: 'read' | 'edit', requireAccess: () => void = () => {}): RepoAccess {
    if (use === 'edit') this.noteRepoLimit(roomId, agentId, requireAccess);
    const key = `${roomId}:${agentId}`;
    const round = this.#roundStart(roomId);
    if (this.#repoUse.get(key)?.round !== round) {
      const agent = this.#requireRoom(roomId).participants.find(({ id }) => id === agentId);
      const access: RepoAccess = {
        id: undefined,
        roomId,
        agentId,
        agentName: agent?.name ?? '',
        blind: null,
        open: true,
        answered: false,
        passed: false,
        repoBytes: 0,
        repoFiles: new Set(),
        repoEdits: 0,
        repoChanged: new Set(),
      };
      this.#repoUse.set(key, { round, access });
    }
    const { access } = this.#repoUse.get(key)!;
    const problem = () => {
      requireAccess();
      // Cada ronda tiene su tope: una edición que quedó a medias no puede gastar el de la anterior.
      if (use === 'edit' && this.#roundStart(roomId) !== round) return 'La persona escribió mientras tanto: no se guardó. Leé lo nuevo y volvé a intentarlo';
      return this.#repoProblem(roomId, agentId, use);
    };
    // Un Proxy y no una copia: las lecturas y las ediciones suman en los mismos topes.
    return new Proxy(access, { get: (target, name) => (name === 'problem' ? problem : Reflect.get(target, name)) });
  }

  #repoProblem(roomId: string, agentId: string, use: 'read' | 'edit'): string | null {
    const room = this.#requireRoom(roomId);
    const agent = room.participants.find(({ id }) => id === agentId);
    if (!agent) return 'Ya no estás en esa sala.';
    if (agent.guest) return 'Un invitado de otra sala no accede al repo.';
    if (!room.repo) return 'Esta sala no tiene un repo asociado.';
    if (!agent.readsRepo) return 'No tenés habilitada la lectura del repo. Pedísela a la persona con send.';
    if (use === 'read') return null;
    if (room.editor !== agentId) return 'No podés editar el repo: la persona no te eligió para eso.';
    const blocked = this.blockedReason(room, agentId) ?? this.outsideTextReason(roomId);
    return blocked && `${blocked}: no se guardó. Podés seguir leyendo.`;
  }

  // Con texto de un tercero en la ronda, los agentes opinan pero no modifican nada hasta que escriba la persona.
  outsideTextReason(roomId: string): string | null {
    const found = this.#db
      .prepare(
        `SELECT 1 FROM events e JOIN agents a ON a.id = e.author
         WHERE e.room_id = ? AND e.type = 'message' AND e.seq > ? AND a.guest_room IS NOT NULL
           AND json_extract(e.meta, '$.outside.echoOf') IS NULL LIMIT 1`,
      )
      .get(roomId, this.#roundStart(roomId));
    return found ? OUTSIDE_TEXT : null;
  }

  #guestCallsInRound(roomId: string): number {
    const row = this.#db
      .prepare(`SELECT COUNT(*) AS total FROM events WHERE room_id = ? AND type = 'message' AND seq > ? AND json_extract(meta, '$.guestCall') = 1`)
      .get(roomId, this.#roundStart(roomId));
    return row!.total as number;
  }

  #requireLink({ participants, metasala }: Room): Participant {
    const link = participants.find(({ convenes }) => convenes);
    if (!link || metasala) throw new RequestError(409, NO_METASALA);
    return link;
  }

  #pendingRaise({ id, linkedSince }: Room, body: string): RoomEvent | undefined {
    const row = this.#db
      .prepare(
        `${SELECT_EVENT} WHERE e.room_id = ? AND e.type = 'raise' AND e.body = ? AND e.seq > ?
           AND NOT EXISTS (SELECT 1 FROM events o WHERE o.room_id = e.room_id AND json_extract(o.meta, '$.outside.echoOf') = e.seq)
         ORDER BY e.seq LIMIT 1`,
      )
      .get(id, body, linkedSince ?? 0);
    return row && toEvent(row);
  }

  // Por quién lo escribió y no por quién sigue en la sala: quitar el vínculo no deja a la vista lo que bajó.
  isFromMetasala({ author, metasala }: RoomEvent): boolean {
    return metasala != null || this.#db.prepare('SELECT guest_convenes AS convenes FROM agents WHERE id = ?').get(author)?.convenes === 1;
  }

  setSpokesperson(roomId: string, agentId: string | null): void {
    this.change(roomId, (room) => {
      this.#requireLink(room);
      if (room.spokesperson === agentId) return null;
      const agent = room.participants.find(({ id }) => id === agentId);
      if (agentId !== null && (!agent || agent.adapter === 'human' || agent.guest)) {
        throw new RequestError(400, 'El vocero tiene que ser un agente de esta sala.');
      }
      this.#db.prepare('UPDATE rooms SET spokesperson = ? WHERE id = ?').run(agentId, roomId);
      for (const id of [room.spokesperson, agentId]) if (id) this.saveSession(roomId, id, null);
      const dropped = room.raises.length === 0 ? '' : room.raises.length === 1 ? ' La propuesta que estaba pendiente quedó descartada.' : ' Las propuestas que estaban pendientes quedaron descartadas.';
      return {
        type: 'rules',
        author: HUMAN_ID,
        body: `${
          agent
            ? `${agent.name} es el vocero: propone textos para la mesa. Nada sube sin que lo mandes vos.`
            : 'La sala no tiene vocero: a la mesa solo sube lo que escribís vos.'
        }${dropped}`,
        details: { spokesperson: true },
      };
    });
  }

  // Solo las del vocero de ahora, y de cuando ya lo era: cambiarlo o quitarlo deja sin efecto lo que había propuesto el anterior.
  #openRaises(roomId: string, since: number, spokesperson: string | null): RaiseRequest[] {
    if (spokesperson === null) return [];
    const named = this.#db
      .prepare(`SELECT MAX(seq) AS seq FROM events WHERE room_id = ? AND type = 'rules' AND json_extract(meta, '$.spokesperson') = 1`)
      .get(roomId)!.seq as number | null;
    return this.#db
      .prepare(
        `SELECT e.seq, e.author AS agentId, e.body AS text, e.created_at AS at FROM events e
         WHERE e.room_id = ? AND e.type = 'raise_request' AND e.seq > ? AND e.author = ?
           AND NOT EXISTS (SELECT 1 FROM events o WHERE o.room_id = e.room_id AND o.type IN ('raise', 'raise_decline') AND json_extract(o.meta, '$.request') = e.seq)
         ORDER BY e.seq`,
      )
      .all(roomId, Math.max(since, named ?? 0), spokesperson) as unknown as RaiseRequest[];
  }

  declineRaise(roomId: string, request: number): void {
    this.change(roomId, (room) => {
      const proposal = room.raises.find(({ seq }) => seq === request);
      if (!proposal) throw new RequestError(404, NO_OPEN_RAISE);
      const name = room.participants.find(({ id }) => id === proposal.agentId)?.name ?? 'un agente';
      return { type: 'raise_decline', author: HUMAN_ID, body: `Descartaste la propuesta de ${name} para la mesa.`, details: { request } };
    });
  }

  proposeRaise(roomId: string, agentId: string, text: string, turnId?: string): RoomEvent {
    const body = text.trim();
    if (!body || body.length > MAX_RAISE_CHARS) throw new RequestError(400, `Una propuesta lleva texto, de hasta ${MAX_RAISE_CHARS} caracteres.`);
    return this.change(roomId, (room) => {
      this.#requireLink(room);
      if (room.spokesperson !== agentId) throw new RequestError(409, NOT_SPOKESPERSON);
      const made = this.#db
        .prepare(`SELECT COUNT(*) AS total FROM events WHERE room_id = ? AND type = 'raise_request' AND author = ? AND seq > ?`)
        .get(room.id, agentId, this.#roundStart(room.id))!.total as number;
      if (made >= RAISE_REQUESTS_PER_ROUND) {
        throw new RequestError(409, `Ya propusiste ${RAISE_REQUESTS_PER_ROUND} textos para la mesa desde el último mensaje de la persona: no se propuso.`);
      }
      return { type: 'raise_request', author: agentId, body, details: { ...(turnId && { turnId }) } };
    })!;
  }

  // Sube lo que escribe la persona o la propuesta que aprueba: con su texto exacto, o con el que ella dejó al editarla. Lo lleva el puente, que lee la sala como su participante.
  raise(roomId: string, sent: { body?: string; request?: number; clientId: string }): { event: RoomEvent; created: boolean } {
    const result = transaction(this.#db, () => {
      const room = this.#requireRoom(roomId);
      const link = this.#requireLink(room);
      const previous = this.#findByClientId({ roomId: room.id, author: HUMAN_ID, body: '' }, sent.clientId);
      if (previous) {
        // Sin texto pide la propuesta tal cual, y eso no es lo que subió si la persona la ajustó.
        const otherText = sent.body === undefined ? previous.raise?.edited : previous.body !== sent.body.trim();
        if (previous.type !== 'raise' || previous.raise?.request !== (sent.request ?? null) || otherText) {
          throw clientIdReused();
        }
        return { event: previous, created: false };
      }
      let body = sent.body?.trim() ?? '';
      let edited = false;
      if (sent.request !== undefined) {
        const proposal = this.#db
          .prepare(`SELECT body FROM events WHERE room_id = ? AND seq = ? AND type = 'raise_request'`)
          .get(room.id, sent.request);
        if (!proposal || !room.raises.some(({ seq }) => seq === sent.request)) throw new RequestError(proposal ? 409 : 404, NO_OPEN_RAISE);
        edited = sent.body !== undefined && body !== proposal.body;
        if (sent.body === undefined) body = proposal.body as string;
      }
      if (!/\S/.test(body)) throw new RequestError(400, 'Escribí algo para mandar a la mesa.');
      if (body.length > MAX_RAISE_CHARS) throw new RequestError(400, `A la mesa van hasta ${MAX_RAISE_CHARS} caracteres por mensaje.`);
      const event = this.#insertEvent({
        roomId: room.id,
        type: 'raise',
        author: HUMAN_ID,
        body,
        clientId: sent.clientId,
        details: { ...(sent.request !== undefined && { request: sent.request }), ...(edited && { edited }), wakes: [link.id] },
      });
      return { event, created: true };
    });
    if (result.created) this.#publishChange(result.event);
    return result;
  }

  requireNoChanges({ pendingChanges }: Room): void {
    if (pendingChanges > 0) throw new RequestError(409, 'Primero aplicá o descartá los cambios pendientes.');
  }

  addNotice(roomId: string, body: string): void {
    this.change(roomId, () => ({ type: 'notice', author: SYSTEM_ID, body }));
  }

  change(
    roomId: string,
    apply: (room: Room) => Omit<NewEvent, 'roomId'> | null,
    onSaved: () => void = () => {},
  ): RoomEvent | null {
    const event = transaction(this.#db, () => {
      const change = apply(this.#requireRoom(roomId));
      return change && this.#insertEvent({ ...change, roomId });
    });
    if (event) {
      onSaved();
      this.#publishChange(event);
    }
    return event;
  }

  editsInRound(roomId: string, agentId: string): number {
    const row = this.#db
      .prepare(
        `SELECT COUNT(*) AS total FROM events WHERE room_id = ? AND type = 'doc_patch' AND author = ? AND seq >
           (SELECT COALESCE(MAX(seq), 0) FROM events WHERE room_id = ? AND type = 'message' AND author = ?)`,
      )
      .get(roomId, agentId, roomId, HUMAN_ID);
    return row!.total as number;
  }

  prepareExternalCharge(roomId: string, agentId: string, resource: QuotaResource, units: number): () => void {
    const frozen = this.#quotaState(roomId, agentId);
    const initial = resource === 'doc_edit' && !this.#requireRoom(roomId).rules.unlimited
      ? Math.max(0, 10 - this.editsInRound(roomId, agentId)) : undefined;
    return this.#quotas.prepare(roomId, agentId, resource, units, frozen, initial);
  }

  beforeExternalRead(roomId: string, agentId: string): void {
    const frozen = this.#quotaState(roomId, agentId);
    this.#quotas.beforeRead(roomId, agentId, frozen);
  }

  #quotaState(roomId: string, agentId: string): QuotaFreeze {
    this.requireMember(roomId, agentId);
    const room = this.#requireRoom(roomId);
    this.#syncQuotas(room);
    return this.#quotaFreeze(room, Boolean(room.participants.find(({ id }) => id === agentId)?.muted));
  }

  #quotaFreeze(room: Room, muted: boolean): QuotaFreeze {
    return room.paused ? 'paused' : room.status === 'stopped' ? 'stopped' : muted ? 'muted' : !room.rules.unlimited ? 'limited' : null;
  }

  #syncQuotas(room: Room): void {
    // Incluye ausentes: salir y entrar no permite acumular durante un silencio.
    const muted = new Set(this.#db.prepare('SELECT agent_id FROM room_agents WHERE room_id = ? AND muted = 1').all(room.id).map((row) => row.agent_id as string));
    this.#quotas.sync(room.id, (agentId) => this.#quotaFreeze(room, muted.has(agentId)));
  }

  #enterLimit({ id, rules }: Room): RoomEvent {
    this.#setStatus(id, 'limit');
    return this.#insertEvent({
      roomId: id,
      type: 'pause',
      author: SYSTEM_ID,
      body: `Los agentes llegaron al tope de la ronda: ${rules.maxAgentMessagesPerRound}.`,
    });
  }

  #agentMessagesInRound(roomId: string): number {
    const row = this.#db
      .prepare(
        `WITH last AS (
           SELECT COALESCE(MAX(e.seq), 0) AS seq FROM events e WHERE e.room_id = ? AND e.type = 'message'
             AND (e.author = ? OR (json_extract(e.meta, '$.guestCall') = 1
               AND (SELECT json_extract(rules, '$.metasalaLiftsLimit') FROM rooms WHERE id = e.room_id) = 1))
         )
         SELECT COUNT(*) AS total FROM events e, last WHERE e.room_id = ? AND e.type = 'message' AND e.seq > last.seq
           AND COALESCE(json_extract(e.meta, '$.blind'), last.seq) = last.seq
           AND e.author NOT IN (SELECT id FROM agents WHERE guest_room IS NOT NULL)`,
      )
      .get(roomId, HUMAN_ID, roomId);
    return row!.total as number;
  }

  session(roomId: string, agentId: string): string | null {
    const row = this.#db
      .prepare('SELECT session_id AS id FROM room_agents WHERE room_id = ? AND agent_id = ?')
      .get(roomId, agentId);
    return row!.id as string | null;
  }

  saveSession(roomId: string, agentId: string, sessionId: string | null): void {
    this.#db
      .prepare('UPDATE room_agents SET session_id = ? WHERE room_id = ? AND agent_id = ?')
      .run(sessionId, roomId, agentId);
  }

  turnContext(turn: Turn, continuing: boolean): TurnContext {
    const since = continuing ? this.cursor(turn.roomId, turn.agentId) : 0;
    const rows = this.#db
      .prepare(
        `${SELECT_EVENT} WHERE e.room_id = ? AND e.seq > ? AND e.seq <= ? AND (e.author <> ? OR e.type = 'doc_patch') AND ${FOR_AGENTS}
         ORDER BY e.seq DESC`,
      )
      .iterate(turn.roomId, since, turn.frontier, continuing ? turn.agentId : '');
    const { events, hasMore } = takePage(rows, MAX_PROMPT_CHARS, (event) => JSON.stringify(event).length);
    return { events: events.reverse(), omittedSince: hasMore ? since : null, people: this.everyone(turn.roomId) };
  }

  pageForTurn(turn: Turn, since: number): Page {
    requireOpen(turn);
    return this.pageSince(turn.roomId, since, turn.frontier);
  }

  eventsSince(roomId: string, since: number, limit = -1): RoomEvent[] {
    this.#requireRoom(roomId);
    return this.#db
      .prepare(`${SELECT_EVENT} WHERE e.room_id = ? AND e.seq > ? ORDER BY e.seq LIMIT ?`)
      .all(roomId, since, limit)
      .map(toEvent);
  }

  pageSince(roomId: string, since: number, upTo = Number.MAX_SAFE_INTEGER): Page {
    const rows = this.#db
      .prepare(`${SELECT_EVENT} WHERE e.room_id = ? AND e.seq > ? AND e.seq <= ? AND ${FOR_AGENTS} ORDER BY e.seq`)
      .iterate(roomId, since, upTo);
    const { events, hasMore } = takePage(rows, MAX_PAGE_BYTES, sizeOf);
    return { events, nextCursor: events.at(-1)?.seq ?? since, hasMore };
  }

  // Durante una ronda a ciegas, un externo ve solo hasta la pregunta.
  #visibleTo(roomId: string): number {
    return this.#blindRounds.get(roomId)?.question ?? Number.MAX_SAFE_INTEGER;
  }

  #lastReadable(roomId: string): number {
    const row = this.#db
      .prepare(`SELECT COALESCE(MAX(e.seq), 0) AS seq FROM events e WHERE e.room_id = ? AND e.seq <= ? AND ${FOR_AGENTS}`)
      .get(roomId, this.#visibleTo(roomId));
    return row!.seq as number;
  }

  #roundStart(roomId: string): number {
    const row = this.#db
      .prepare(`SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE room_id = ? AND type = 'message' AND author = ?`)
      .get(roomId, HUMAN_ID);
    return row!.seq as number;
  }

  // Un solo criterio para publicar y para despertar, que solo cuenta lo que el agente no leyó.
  #mayAnswer(roomId: string, agentId: string, span: Span): boolean {
    return this.#isCalled(roomId, agentId, span) || this.#owesReply(roomId, agentId, span);
  }

  // De esta ronda, posterior a since y visible.
  #isCalled(roomId: string, agentId: string, { since = 0, upTo = this.#visibleTo(roomId) }: Span = {}): boolean {
    const from = Math.max(since, this.#roundStart(roomId) - 1);
    return (
      this.#db
        .prepare(
          `SELECT 1 FROM events e, json_each(${CALLED}) AS c
           WHERE e.room_id = ? AND e.seq > ? AND e.seq <= ? AND ${CALLS_AGENTS} AND c.value = ? LIMIT 1`,
        )
        .get(roomId, from, upTo, agentId) !== undefined
    );
  }

  hasLastReply(roomId: string, agentId: string): boolean {
    return !this.#isCalled(roomId, agentId) && this.#owesReply(roomId, agentId);
  }

  // La persona lo mencionó y después escribió otra cosa: le queda un mensaje para contestar.
  #owesReply(roomId: string, agentId: string, { since = 0, upTo = this.#visibleTo(roomId), moved = null }: Span & { moved?: number | null } = {}): boolean {
    const row = this.#db
      .prepare(
        `WITH asked AS (
           SELECT MAX(e.seq) AS seq FROM events e, json_each(${CALLED}) AS c
           WHERE e.room_id = :room AND e.type = 'message' AND e.author = :human AND c.value = :agent
             AND e.seq > :since AND e.seq <= :upTo
             AND EXISTS (SELECT 1 FROM json_each(e.meta, '$.mentions') WHERE value = :agent)
         ), moved AS (
           SELECT COALESCE(MIN(e.seq), :moved) AS seq FROM events e, asked
           WHERE e.room_id = :room AND e.type = 'message' AND e.author = :human AND e.seq > asked.seq
         )
         SELECT 1 FROM asked, moved
         WHERE asked.seq IS NOT NULL AND moved.seq IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM events e WHERE e.room_id = :room AND (
             (e.type = 'message' AND e.author = :agent AND e.seq > moved.seq)
             OR (e.type = 'stop' AND e.seq > asked.seq)
             OR (e.type IN ('mute', 'leave') AND e.seq > asked.seq AND json_extract(e.meta, '$.agent') = :agent)
           )
         )`,
      )
      .get({ room: roomId, human: HUMAN_ID, agent: agentId, since, upTo, moved });
    return row !== undefined;
  }

  pageForExternal(roomId: string, since: number): Page {
    return this.pageSince(roomId, since, this.#visibleTo(roomId));
  }

  // Las mismas fronteras que leer: un turno ve hasta donde empezó; en una ronda a ciegas, hasta la pregunta.
  attachmentForTurn(turn: Turn, id: string) {
    requireOpen(turn);
    return this.attachments.read(turn.roomId, id, turn.frontier, turn.agentId);
  }

  attachmentForExternal(roomId: string, agentId: string, id: string) {
    return this.attachments.read(roomId, id, this.#visibleTo(roomId), agentId);
  }

  postAsExternal(sent: NewMessage): PostResult | { missed: Page } {
    const message = withAsk(sent);
    const missed = this.#missedBy(message);
    return missed ? { missed } : this.postMessage(message);
  }

  #missedBy(message: NewMessage): Page | null {
    const { roomId, author, clientId, body, ask = null } = message;
    if (clientId !== undefined && this.#findByClientId(message, clientId)) return null;
    // Si está frenado, lo rechaza postMessage, que además registra el tope.
    if (this.blockedReason(this.#requireRoom(roomId), author)) return null;

    const cursor = this.cursor(roomId, author);
    if (!this.#hasMessagesAfter(roomId, author, cursor)) return null;

    const key = `${roomId}:${author}`;
    const round = this.#roundStart(roomId);
    const held = this.#held.get(key);
    const isRetry = held?.body === body && held.ask === ask && cursor < held.upTo;
    if (held?.round === round && !isRetry) return null;

    const page = this.pageForExternal(roomId, cursor);
    this.#held.set(key, { round, upTo: page.nextCursor, body, ask });
    return page;
  }

  #hasMessagesAfter(roomId: string, agentId: string, seq: number): boolean {
    return (
      this.#db
        .prepare(`SELECT 1 FROM events WHERE room_id = ? AND seq > ? AND type = 'message' AND author <> ? LIMIT 1`)
        .get(roomId, seq, agentId) !== undefined
    );
  }

  cursor(roomId: string, agentId: string): number {
    const row = this.#db
      .prepare('SELECT last_read_seq AS cursor FROM room_agents WHERE room_id = ? AND agent_id = ?')
      .get(roomId, agentId);
    return row!.cursor as number;
  }

  readUnread(roomId: string, agentId: string, requireAccess: () => void = () => {}): Page {
    return transaction(this.#db, () => {
      // Dentro de la transacción: otro proceso no puede renovar la credencial entre este control y el avance del cursor.
      requireAccess();
      const page = this.pageForExternal(roomId, this.cursor(roomId, agentId));
      this.#db
        .prepare('UPDATE room_agents SET last_read_seq = ? WHERE room_id = ? AND agent_id = ?')
        .run(page.nextCursor, roomId, agentId);
      return page;
    });
  }

  unreadFromOthers(roomId: string, agentId: string): number {
    const row = this.#db
      .prepare(
        `SELECT COUNT(*) AS total FROM events e
         WHERE e.room_id = ? AND e.seq > ? AND e.author <> ? AND ${WAKES_AGENTS}`,
      )
      .get(roomId, this.cursor(roomId, agentId), agentId);
    return row!.total as number;
  }

  noteExternalCall(roomId: string, agentId: string): void {
    this.requireMember(roomId, agentId);
    this.#external.touch(roomId, agentId);
  }

  startListening(roomId: string, agentId: string): () => void {
    return this.#external.beginWait(roomId, agentId);
  }

  joinSeq(roomId: string, agentId: string): number {
    const row = this.#db
      .prepare(`SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE room_id = ? AND type = 'join' AND author = ?`)
      .get(roomId, agentId);
    return row!.seq as number;
  }

  lastSeq(roomId: string): number {
    return this.#db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE room_id = ?').get(roomId)!.seq as number;
  }

  // Solo mira el registro, que no cambia: preguntar de nuevo da siempre lo mismo.
  newsAt(roomId: string, agentId: string, since: number): number | null {
    const news = this.#db
      .prepare(`SELECT e.created_at AS at FROM events e WHERE e.room_id = :room AND e.seq > :since AND ${WAKES} ORDER BY e.seq LIMIT 1`)
      .get({ room: roomId, since, agent: agentId });
    return news ? Date.parse(news.at as string) : null;
  }

  async waitForUnread(roomId: string, agentId: string, timeoutMs: number, signal: AbortSignal, requireAccess: () => void = () => {}): Promise<Page> {
    this.requireMember(roomId, agentId);
    const end = this.startListening(roomId, agentId);
    try {
      const page = await this.#waitForUnread(roomId, agentId, timeoutMs, signal, requireAccess);
      if (page) return page;
      // Sin novedades tampoco contesta quien perdió el acceso mientras esperaba.
      requireAccess();
      return { events: [], nextCursor: this.cursor(roomId, agentId), hasMore: false };
    } finally {
      end();
    }
  }

  #wasWoken(roomId: string, agentId: string, since: number): boolean {
    return (
      this.#db
        .prepare(`SELECT 1 FROM events e WHERE e.room_id = :room AND e.seq > :since AND ${WOKEN} LIMIT 1`)
        .get({ room: roomId, since, agent: agentId }) !== undefined
    );
  }

  hasNews(roomId: string, agentId: string): boolean {
    return this.#newsFor(roomId, agentId) !== null;
  }

  #newsFor(roomId: string, agentId: string): { called: boolean } | null {
    this.requireMember(roomId, agentId);
    if (this.#blindRounds.has(roomId)) return null;
    // Otra espera del mismo agente pudo haberse llevado los mensajes.
    const cursor = this.cursor(roomId, agentId);
    const called = this.#mayAnswer(roomId, agentId, { since: cursor });
    const unfinished = cursor < (this.#unfinished.get(`${roomId}:${agentId}`) ?? 0);
    return called || unfinished || this.#wasWoken(roomId, agentId, cursor) ? { called } : null;
  }

  #readNews(roomId: string, agentId: string, requireAccess: () => void): Page | null {
    const news = this.#newsFor(roomId, agentId);
    if (!news) return null;
    const page = this.readUnread(roomId, agentId, requireAccess);
    if (news.called && page.hasMore) this.#unfinished.set(`${roomId}:${agentId}`, this.#lastReadable(roomId));
    return page;
  }

  #waitForUnread(roomId: string, agentId: string, timeoutMs: number, signal: AbortSignal, requireAccess: () => void): Promise<Page | null> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (settle: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unsubscribe();
        signal.removeEventListener('abort', giveUp);
        settle();
      };
      const giveUp = () => finish(() => resolve(null));
      const check = () => {
        try {
          const page = this.#readNews(roomId, agentId, requireAccess);
          if (page) finish(() => resolve(page));
        } catch (error) {
          finish(() => reject(error));
        }
      };

      const timer = setTimeout(giveUp, timeoutMs);
      const unsubscribe = this.subscribe((notice) => {
        if (notice.type === 'event' && notice.event.roomId === roomId) check();
      });
      signal.addEventListener('abort', giveUp);
      if (signal.aborted) giveUp();
      else check();
    });
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #toRoom(row: unknown): Room {
    const { commitMessage, commitBy, meta, ...room } = row as Omit<Room, 'metasala' | 'paused' | 'rules' | 'roundMessages' | 'colors' | 'participants' | 'turn' | 'blind' | 'queue' | 'documentVersion' | 'lastMessageSeq' | 'lastMentionSeq' | 'commands' | 'run' | 'proposal' | 'asks'> & {
      paused: number;
      rules: string;
      commitMessage: string | null;
      commitBy: string | null;
      meta: number;
    };
    const entrants = this.#db
      .prepare(
        `SELECT a.id, a.name, a.adapter, a.model, a.color, a.guest_room AS guestRoom, a.guest_convenes AS guestConvenes, ra.present, ra.muted, ra.role, ra.reads_repo AS readsRepo
         FROM room_agents ra JOIN agents a ON a.id = ra.agent_id WHERE ra.room_id = ? ORDER BY ra.rowid`,
      )
      .all(room.id) as unknown as (Omit<Participant, 'muted' | 'readsRepo' | 'guest' | 'convenes'> & { present: number; muted: number; readsRepo: number; guestRoom: string | null; guestConvenes: number })[];
    const participants = entrants.filter(({ present }) => present === 1);
    const colors = roomColors(entrants);
    const absentReaders = this.#db
      .prepare(
        `SELECT a.name FROM room_agents ra JOIN agents a ON a.id = ra.agent_id
         WHERE ra.room_id = ? AND ra.present = 0 AND ${READS_REPO} ORDER BY ra.rowid`,
      )
      .all(room.id)
      .map(({ name }) => name as string);
    const link = participants.find(({ guestConvenes }) => guestConvenes === 1);
    const linkedSince = link
      ? ((this.#db.prepare(`SELECT MAX(seq) AS seq FROM events WHERE room_id = ? AND type = 'join' AND author = ?`).get(room.id, link.id)!.seq as number | null) ?? 0)
      : null;
    const turn = this.#turns.get(room.id);
    const blind = this.#blindRounds.get(room.id)?.agents;
    const convened = [...(blind ?? [])].flatMap(([id, state]) => (state === 'pending' ? [id] : []));
    const run = this.#db.prepare(`${SELECT_RUN} ORDER BY r.rowid DESC LIMIT 1`).get(room.id) as Run | undefined;
    const document = this.#db.prepare('SELECT MAX(version) AS version FROM doc_versions WHERE room_id = ?').get(room.id);
    const lastFromOthers = (mentioningPerson: boolean) =>
      (this.#db
        .prepare(
          `SELECT e.seq FROM events e WHERE e.room_id = ? AND e.type = 'message' AND e.author <> ?
           ${mentioningPerson ? `AND EXISTS (SELECT 1 FROM json_each(e.meta, '$.mentions') WHERE value = '${HUMAN_ID}')` : ''}
           ORDER BY e.seq DESC LIMIT 1`,
        )
        .get(room.id, HUMAN_ID)?.seq as number | undefined) ?? 0;
    return {
      ...room,
      documentVersion: (document!.version as number | null) ?? 0,
      lastMessageSeq: lastFromOthers(false),
      lastMentionSeq: lastFromOthers(true),
      absentReaders,
      paused: room.paused === 1,
      ...(meta === 1 && { metasala: true as const }),
      rules: { unlimited: false, metasalaLiftsLimit: false, ...JSON.parse(room.rules) },
      commands: this.#acceptedCommands(room.id, room.repo),
      run: run ?? null,
      proposal: commitMessage !== null && commitBy !== null ? { message: commitMessage, by: commitBy } : null,
      asks: this.#asks.open(room.id),
      linkedSince,
      raises: linkedSince === null ? [] : this.#openRaises(room.id, linkedSince, room.spokesperson),
      roundMessages: this.#agentMessagesInRound(room.id),
      colors,
      participants: participants.map(({ present, readsRepo, guestRoom, guestConvenes, ...participant }) => ({
        ...participant,
        color: colors[participant.id]!,
        muted: participant.muted === 1,
        ...(guestRoom !== null && { guest: true as const }),
        ...(guestConvenes === 1 && { convenes: true as const }),
        ...(participant.adapter === 'external' && {
          presence: this.#external.snapshot(room.id, participant.id),
          readsRepo: readsRepo === 1 || room.editor === participant.id,
          repoAllowed: readsRepo === 1,
        }),
      })),
      turn: turn ? { id: turn.id, agentId: turn.agentId, startedAt: turn.startedAt, ...(turn.step && { step: turn.step }) } : null,
      blind: blind ? Object.fromEntries(blind) : null,
      queue: [...new Set([...convened, ...(this.#queues.get(room.id) ?? [])])],
    };
  }

  #acceptedCommands(roomId: string, repo: string | null): string[] {
    return this.#db
      .prepare(
        `SELECT command FROM repo_runs
         WHERE room_id = ? AND repo = ? AND state NOT IN ('pending', 'rejected', 'withdrawn')
         GROUP BY command ORDER BY MAX(rowid) DESC LIMIT ?`,
      )
      .all(roomId, repo, MAX_ACCEPTED_COMMANDS)
      .map(({ command }) => command as string);
  }

  #setStatus(roomId: string, status: RoomStatus): void {
    this.#db.prepare('UPDATE rooms SET status = ? WHERE id = ?').run(status, roomId);
  }

  #setAgentState(roomId: string, agentId: string, state: 'waiting' | 'thinking'): void {
    this.#db
      .prepare('UPDATE room_agents SET state = ? WHERE room_id = ? AND agent_id = ?')
      .run(state, roomId, agentId);
  }

  #markRead({ roomId, agentId, frontier }: Turn): void {
    this.#db
      .prepare('UPDATE room_agents SET last_read_seq = MAX(last_read_seq, ?) WHERE room_id = ? AND agent_id = ?')
      .run(frontier, roomId, agentId);
  }

  #requireRoom(id: string): Room {
    const row = this.#db.prepare(`${SELECT_ROOM} WHERE id = ?`).get(id);
    if (!row) throw new RequestError(404, 'La sala no existe.');
    return this.#toRoom(row);
  }

  #formerNames(roomId: string): string[] {
    return this.#db
      .prepare(
        `SELECT json_extract(meta, '$.formerName') AS name FROM events
         WHERE room_id = ? AND type = 'notice' AND json_extract(meta, '$.formerName') IS NOT NULL`,
      )
      .all(roomId)
      .map(({ name }) => name as string);
  }

  #isMember(roomId: string, agentId: string): boolean {
    return (
      this.#db
        .prepare('SELECT 1 FROM room_agents WHERE room_id = ? AND agent_id = ? AND present = 1')
        .get(roomId, agentId) !== undefined
    );
  }

  #requireRoomFor({ id, participants, metasala }: Room, agentId: string): void {
    const agent = this.#db.prepare('SELECT adapter, guest_room AS guestRoom FROM agents WHERE id = ?').get(agentId);
    if (metasala && agent?.guestRoom == null) throw new RequestError(409, METASALA_ENTRY);
    if (agent && agent.guestRoom !== null) {
      if (agent.guestRoom !== id) throw new RequestError(404, 'No existe esa sala.');
      // Quitarlo es definitivo: si pudiera volver con la misma credencial, sacarlo no serviría de nada.
      if (this.everyone(id).some((person) => person.id === agentId)) {
        throw new RequestError(403, 'Un invitado que salió de la sala no vuelve con la misma credencial.');
      }
    }
    const externals = participants.filter(({ adapter }) => adapter === 'external').length;
    if (agent?.adapter === 'external' && externals >= MAX_EXTERNALS) {
      throw new RequestError(409, `La sala ya tiene ${MAX_EXTERNALS} agentes conectados por su cuenta. La persona puede quitar alguno.`);
    }
  }

  #addParticipant(roomId: string, agentId: string): RoomEvent {
    const guest = this.#db.prepare('SELECT guest_room AS room FROM agents WHERE id = ?').get(agentId)?.room != null;
    this.#db
      .prepare(
        `INSERT INTO room_agents (room_id, agent_id, reads_repo) VALUES (?, ?, ?)
         ON CONFLICT (room_id, agent_id) DO UPDATE SET present = 1`,
      )
      .run(roomId, agentId, Number(!guest));
    const reads = this.#db
      .prepare(
        `SELECT 1 FROM room_agents ra JOIN agents a ON a.id = ra.agent_id JOIN rooms r ON r.id = ra.room_id
         WHERE ra.room_id = ? AND ra.agent_id = ? AND r.repo IS NOT NULL AND ${READS_REPO}`,
      )
      .get(roomId, agentId);
    return this.#insertEvent({ roomId, type: 'join', author: agentId, ...(reads && { details: { readsRepo: true } }) });
  }

  #findByClientId({ roomId, author }: NewMessage, clientId: string): RoomEvent | undefined {
    const row = this.#db
      .prepare(`${SELECT_EVENT} WHERE e.room_id = ? AND e.author = ? AND e.client_id = ?`)
      .get(roomId, author, clientId);
    return row && toEvent(row);
  }

  #resolveMentions(participants: Participant[], message: NewMessage): string[] {
    const byKey = new Map(participants.map((participant) => [nameKey(participant.name), participant.id]));
    const explicit = (message.mentions ?? []).map((name) => {
      const id = byKey.get(nameKey(name.replace(/^@/, '')));
      if (id) return id;
      const names = participants.map((participant) => participant.name).join(', ');
      throw new RequestError(400, `"${name}" no está en la sala. Participantes: ${names}.`);
    });
    const written = mentionedKeys(message.body);
    if (message.author === HUMAN_ID) this.#requirePresent(message, byKey);
    const inText = written.flatMap((key) => byKey.get(key) ?? []);
    return [...new Set([...inText, ...explicit])].filter((id) => id !== message.author);
  }

  // Ignorar esa mención convocaría a todos, si la sala tiene esa regla.
  #requirePresent({ roomId, body }: NewMessage, present: Map<string, string>): void {
    const called = mentionedKeys(body).filter((key) => !present.has(key));
    const gone = called.length > 0 && this.everyone(roomId).find(({ name }) => called.includes(nameKey(name)));
    if (gone) {
      throw new RequestError(409, `${gone.name} ya no está en la sala. Si querés escribir su nombre, sacale el @.`);
    }
  }

  #insertEvent(event: NewEvent): RoomEvent {
    const notice = event.notice && asRecordNotice(event.type, event.notice);
    // El registro no se corrige: lo que después no se podría leer no se guarda.
    if (event.notice && !notice) {
      throw new Error(`El aviso ${event.notice.code} no va en un evento ${event.type}, o le falta un valor.`);
    }
    // El texto de un aviso con datos sale de ellos: así no pueden decir cosas distintas.
    const body = notice ? recordText(notice) : event.body;
    const meta = { ...(event.mentions?.length && { mentions: event.mentions }), ...event.details, ...(notice && { notice }) };
    const { lastInsertRowid } = this.#db
      .prepare(
        `INSERT INTO events (room_id, type, author, body, meta, client_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.roomId,
        event.type,
        event.author,
        body ?? null,
        Object.keys(meta).length > 0 ? JSON.stringify(meta) : null,
        event.clientId ?? null,
        new Date().toISOString(),
      );
    return toEvent(this.#db.prepare(`${SELECT_EVENT} WHERE e.seq = ?`).get(lastInsertRowid));
  }

  #publishChange(event: RoomEvent): void {
    this.#syncQuotas(this.#requireRoom(event.roomId));
    this.#publish({ type: 'event', event });
    this.#publishRoom(event.roomId);
  }

  #publishRoom(roomId: string): void {
    const room = this.#requireRoom(roomId);
    this.#syncQuotas(room);
    this.#publish({ type: 'room', room });
  }

  #publish(notice: Notice): void {
    for (const listener of this.#listeners) {
      try {
        listener(notice);
      } catch (error) {
        console.error('No se pudo avisar a una conexión:', error);
      }
    }
  }
}
