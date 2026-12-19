import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  CLIENT_CAPABILITIES_META_KEY,
  MissingRequiredClientCapabilityError,
  ProtocolError,
  ProtocolErrorCode,
  type ClientCapabilities,
  type ServerContext,
  type ServerExtension,
} from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { Agents } from './agents.ts';
import { RequestError } from './errors.ts';
import type { Rooms } from './rooms.ts';
import { failure, success, type ToolResult } from './tool-result.ts';

const TASKS = 'io.modelcontextprotocol/tasks';
const SHORTEST_TASK_MS = 10_000;
// Una tarea contesta en el acto: sin este freno, un chat que insista gastaría pedidos sin parar.
const MAX_OPEN = 3;
const MISSED_POLLS = 4;
const MAX_ENDED = 500;

const due = (keepListening: string) => ({
  reason: 'timeout',
  next: `Se cumplió el plazo que pediste y nadie te convocó. Leé con read y fijate si podés seguir con lo tuyo. Si ya no necesitás un plazo, seguí escuchando ${keepListening}`,
});
const DUE = due('como antes de pedirlo.');
const TASK_DUE = due('con wait sin timeout ni until: queda en segundo plano.');

const newsNotice = (roomName: string, until: number | null) => {
  const deadline = until === null ? '.' : `. Habías pedido un plazo: si todavía lo necesitás, pedí until=${new Date(until).toISOString()}.`;
  return {
    next: `Hay novedades para vos en la sala «${roomName}»: te convocaron o se levantó lo que te frenaba. Leé con read, respondé si sumás algo y volvé a llamar a wait${deadline} Si ya no tenés la key de esa sala, no hagas nada más que avisarle a la persona.`,
  };
};

interface WaitTask {
  roomId: string;
  agentId: string;
  joinSeq: number;
  since: number;
  startedAt: number;
  until: number | null;
}

type Ending = { status: 'completed'; result: ToolResult } | { status: 'cancelled' };

const BODY_BYTES = 63;
const NONCE_BYTES = 6;
const SIGNATURE_BYTES = 16;

const uuidBytes = (id: string) => Buffer.from(id.replaceAll('-', ''), 'hex');
const uuidText = (bytes: Buffer) => bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const sign = (body: Buffer, secret: string) => createHmac('sha256', secret).update(body).digest().subarray(0, SIGNATURE_BYTES);

// El id lleva todo lo que hace falta para contestar: así la espera sobrevive a un reinicio sin guardar nada.
const ENTRANCES = {
  local: { code: 0, pollMs: 3_000 },
  remote: { code: 1, pollMs: 10_000 },
};

export type Entrance = keyof typeof ENTRANCES;

function sealTask({ roomId, agentId, joinSeq, since, startedAt, until }: WaitTask, entrance: Entrance, secret: string): string {
  const body = Buffer.alloc(BODY_BYTES);
  uuidBytes(roomId).copy(body, 0);
  uuidBytes(agentId).copy(body, 16);
  body.writeUIntBE(joinSeq, 32, 6);
  body.writeUIntBE(since, 38, 6);
  body.writeUIntBE(startedAt, 44, 6);
  body.writeUIntBE(until ?? 0, 50, 6);
  randomBytes(NONCE_BYTES).copy(body, 56);
  body.writeUInt8(ENTRANCES[entrance].code, 62);
  return Buffer.concat([body, sign(body, secret)]).toString('base64url');
}

function openTask(id: string, entrance: Entrance, secretOf: (agentId: string) => string | undefined): WaitTask | null {
  const bytes = Buffer.from(id, 'base64url');
  // Las esperas se recuerdan por su texto: otra forma de escribir los mismos bytes sería otra espera.
  if (bytes.length !== BODY_BYTES + SIGNATURE_BYTES || bytes.toString('base64url') !== id) return null;
  const body = bytes.subarray(0, BODY_BYTES);
  const agentId = uuidText(body.subarray(16, 32));
  const secret = secretOf(agentId);
  if (secret === undefined || !timingSafeEqual(sign(body, secret), bytes.subarray(BODY_BYTES))) return null;
  // Cada entrada lleva su propio registro de esperas: consultada por la otra, una espera terminada volvería a escuchar.
  if (body.readUInt8(62) !== ENTRANCES[entrance].code) return null;
  return {
    roomId: uuidText(body.subarray(0, 16)),
    agentId,
    joinSeq: body.readUIntBE(32, 6),
    since: body.readUIntBE(38, 6),
    startedAt: body.readUIntBE(44, 6),
    until: body.readUIntBE(50, 6) || null,
  };
}

export class OpenWaits {
  readonly #open = new Map<string, { task: WaitTask; timer: NodeJS.Timeout; end: () => void }>();
  readonly #quietMs: number;
  readonly #begin: (task: WaitTask) => () => void;

  constructor(quietMs: number, begin: (task: WaitTask) => () => void) {
    this.#quietMs = quietMs;
    this.#begin = begin;
  }

  keep(id: string, task: WaitTask): void {
    const current = this.#open.get(id);
    clearTimeout(current?.timer);
    const timer = setTimeout(() => this.drop(id), this.#quietMs);
    timer.unref();
    this.#open.set(id, { task, timer, end: current?.end ?? this.#begin(task) });
  }

  count(roomId: string, agentId: string): number {
    return [...this.#open.values()].filter(({ task }) => task.roomId === roomId && task.agentId === agentId).length;
  }

  has(id: string): boolean {
    return this.#open.has(id);
  }

  drop(id: string): void {
    const current = this.#open.get(id);
    if (!current) return;
    clearTimeout(current.timer);
    this.#open.delete(id);
    current.end();
  }

  close(): void {
    for (const id of [...this.#open.keys()]) this.drop(id);
  }
}

export class EndedWaits {
  readonly #kept = new Map<string, { task: WaitTask; ending: Ending }>();
  readonly #forgottenUntil = new Map<number, number>();
  readonly #max: number;

  constructor(max: number) {
    this.#max = max;
  }

  endingOf(id: string): Ending | undefined {
    return this.#kept.get(id)?.ending;
  }

  // Una espera tan vieja como la última olvidada de ese ingreso pudo haber terminado: retomarla sería revivirla.
  mayHaveForgotten({ joinSeq, startedAt }: WaitTask): boolean {
    return startedAt <= (this.#forgottenUntil.get(joinSeq) ?? -1);
  }

  keep(id: string, task: WaitTask, ending: Ending): void {
    this.#kept.set(id, { task, ending });
    if (this.#kept.size <= this.#max) return;
    const [oldest, { task: { joinSeq, startedAt } }] = this.#kept.entries().next().value!;
    this.#kept.delete(oldest);
    this.#forgottenUntil.set(joinSeq, Math.max(startedAt, this.#forgottenUntil.get(joinSeq) ?? 0));
  }
}

const admitsTasks = ({ mcpReq }: ServerContext) => {
  const envelope = mcpReq.envelope as { [CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities } | undefined;
  return envelope?.[CLIENT_CAPABILITIES_META_KEY]?.extensions?.[TASKS] !== undefined;
};

export const dueNotice = (context: ServerContext) => (admitsTasks(context) ? TASK_DUE : DUE);

interface WaitRequest {
  roomId: string;
  agentId: string;
  due: number;
}

interface WaitTasksOptions {
  agents: Agents;
  rooms: Rooms;
  entrance: Entrance;
}

export class WaitTasks {
  readonly #agents: Agents;
  readonly #rooms: Rooms;
  readonly #entrance: Entrance;
  readonly #pollMs: number;
  readonly #waits: OpenWaits;
  readonly #ended = new EndedWaits(MAX_ENDED);

  constructor({ agents, rooms, entrance }: WaitTasksOptions) {
    this.#agents = agents;
    this.#rooms = rooms;
    this.#entrance = entrance;
    this.#pollMs = ENTRANCES[entrance].pollMs;
    this.#waits = new OpenWaits(this.#pollMs * MISSED_POLLS, ({ roomId, agentId }) => rooms.startListening(roomId, agentId));
  }

  extension(token: string | null, parse: (args: unknown) => WaitRequest): ServerExtension {
    return {
      id: TASKS,
      setup: (server) => {
        server.use('tools/call', (request, context, next) => {
          const { name, arguments: args } = request.params as { name: string; arguments?: unknown };
          const started = name === 'wait' && admitsTasks(context) ? this.#start(() => parse(args)) : null;
          return started ?? next(request, context);
        });
        const params = z.looseObject({ taskId: z.string() });
        server.setRequestHandler('tasks/get', { params }, ({ taskId }, context) => this.#check(taskId, this.#find(taskId, token, context)));
        server.setRequestHandler('tasks/cancel', { params }, ({ taskId }, context) => {
          const task = this.#find(taskId, token, context);
          if (!this.#ended.endingOf(taskId)) this.#end(taskId, task, { status: 'cancelled' });
          return {};
        });
      },
    };
  }

  close(): void {
    this.#waits.close();
  }

  // Si devuelve null, contesta la espera de siempre: también los errores del pedido y lo que ya hay para leer.
  #start(parse: () => WaitRequest) {
    let wait: WaitRequest;
    try {
      wait = parse();
    } catch {
      return null;
    }
    const { roomId, agentId, due } = wait;
    const startedAt = Date.now();
    if (due - startedAt < SHORTEST_TASK_MS || this.#waits.count(roomId, agentId) >= MAX_OPEN || this.#rooms.hasNews(roomId, agentId)) return null;
    const task: WaitTask = {
      roomId,
      agentId,
      joinSeq: this.#rooms.joinSeq(roomId, agentId),
      since: this.#rooms.lastSeq(roomId),
      startedAt,
      until: due === Infinity ? null : due,
    };
    const id = sealTask(task, this.#entrance, this.#agents.taskSecret(agentId)!);
    this.#waits.keep(id, task);
    return { resultType: 'task', ...this.#describe(id, task, { status: 'working', statusMessage: 'Escuchando la sala' }) };
  }

  #find(id: string, token: string | null, context: ServerContext): WaitTask {
    if (!admitsTasks(context)) throw new MissingRequiredClientCapabilityError({ requiredCapabilities: { extensions: { [TASKS]: {} } } });
    const task = openTask(id, this.#entrance, (agentId) => this.#agents.taskSecret(agentId));
    const isForgotten = task && !this.#waits.has(id) && !this.#ended.endingOf(id) && this.#ended.mayHaveForgotten(task);
    if (!task || isForgotten || (token !== null && this.#agents.idByToken(token) !== task.agentId)) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'Failed to retrieve task: Task not found');
    }
    return task;
  }

  #check(id: string, task: WaitTask) {
    const ending = this.#ended.endingOf(id) ?? this.#endingOf(task);
    if (!ending) {
      this.#waits.keep(id, task);
      return this.#describe(id, task, { status: 'working' });
    }
    this.#end(id, task, ending);
    return this.#describe(id, task, ending);
  }

  // El registro da el mismo final, salvo que cambie el reloj o la sala: lo que ya se contestó no puede cambiar.
  #end(id: string, task: WaitTask, ending: Ending): void {
    this.#waits.drop(id);
    this.#ended.keep(id, task, ending);
  }

  #endingOf(task: WaitTask): Ending | null {
    const result = this.#resultOf(task);
    return result && { status: 'completed', result };
  }

  #resultOf({ roomId, agentId, joinSeq, since, until }: WaitTask): ToolResult | null {
    try {
      this.#rooms.requireMember(roomId, agentId);
      if (this.#rooms.joinSeq(roomId, agentId) !== joinSeq) {
        throw new RequestError(409, 'Saliste de la sala y volviste a entrar, así que esta espera terminó. Si seguís escuchando, llamá otra vez a wait.');
      }
      const at = this.#rooms.newsAt(roomId, agentId, since);
      if (at !== null && (until === null || at <= until)) return success(newsNotice(this.#rooms.find(roomId).name, until));
      return until !== null && Date.now() >= until ? success(TASK_DUE) : null;
    } catch (error) {
      return failure(error);
    }
  }

  #describe(id: string, { startedAt }: WaitTask, state: { status: string; statusMessage?: string; result?: ToolResult }) {
    return {
      taskId: id,
      createdAt: new Date(startedAt).toISOString(),
      lastUpdatedAt: new Date().toISOString(),
      ttlMs: null,
      pollIntervalMs: this.#pollMs,
      ...state,
    };
  }
}
