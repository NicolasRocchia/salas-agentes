import { setTimeout as sleep } from 'node:timers/promises';
import { MESA_PROTOCOL } from '../shared/network.ts';
import { MAX_NAME_CHARS } from './agents.ts';
import { RequestError } from './errors.ts';
import { CLIENT_ID_REUSED, withinLimit, type Rooms } from './rooms.ts';

export interface UpMessage {
  seq: number;
  voice: string;
  own: boolean;
  body: string;
  direct: boolean;
}

export interface UpPage {
  messages: UpMessage[];
  next: number;
  more: boolean;
}

export interface Raise {
  body: string;
  direct: boolean;
  clientId: string;
}

export interface Up {
  join(signal: AbortSignal): Promise<number>;
  read(since: number, signal: AbortSignal): Promise<UpPage>;
  send(raise: Raise, signal: AbortSignal): Promise<void>;
  changed(signal: AbortSignal): Promise<void>;
  close(): void;
}

class Pulse {
  #pending = false;
  #wake: (() => void) | null = null;

  notify(): void {
    this.#pending = true;
    this.#wake?.();
  }

  async wait(signal: AbortSignal): Promise<void> {
    if (!this.#pending && !signal.aborted) {
      await new Promise<void>((resolve) => {
        const done = () => {
          signal.removeEventListener('abort', done);
          this.#wake = null;
          resolve();
        };
        this.#wake = done;
        signal.addEventListener('abort', done, { once: true });
      });
    }
    this.#pending = false;
  }
}

export class LocalUp implements Up {
  #rooms: Rooms;
  #metaId: string;
  #voiceId: string;
  #pulse = new Pulse();
  #unsubscribe: () => void;

  constructor(rooms: Rooms, metaId: string, voiceId: string) {
    this.#rooms = rooms;
    this.#metaId = metaId;
    this.#voiceId = voiceId;
    this.#unsubscribe = rooms.subscribe((notice) => {
      if (notice.type === 'event' && notice.event.roomId === metaId && notice.event.type === 'message') this.#pulse.notify();
    });
  }

  async join(): Promise<number> {
    this.#rooms.join(this.#metaId, this.#voiceId);
    return 0;
  }

  async read(since: number): Promise<UpPage> {
    const events = this.#rooms.eventsSince(this.#metaId, since, MAX_PAGE_EVENTS);
    const messages = events
      .filter(({ type }) => type === 'message')
      .map(({ seq, author, authorName, body, direct }) => ({ seq, voice: authorName, own: author === this.#voiceId, body: body ?? '', direct }));
    return { messages, next: events.at(-1)?.seq ?? since, more: events.length === MAX_PAGE_EVENTS };
  }

  async send({ body, direct, clientId }: Raise): Promise<void> {
    this.#rooms.requireMember(this.#metaId, this.#voiceId);
    this.#rooms.postMessage({ roomId: this.#metaId, author: this.#voiceId, body, clientId, ...(direct && { outside: { direct: true } }) });
  }

  changed(signal: AbortSignal): Promise<void> {
    return this.#pulse.wait(signal);
  }

  close(): void {
    this.#unsubscribe();
  }
}

const WAIT_SECONDS = 50;
const CALL_TIMEOUT_MS = 30_000;
const MAX_ANSWER_BYTES = 2_000_000;
const MAX_PAGE_EVENTS = 1000;
export const UNREACHABLE = 'No se pudo llegar a la PC que guarda la mesa. Puede estar apagada o haber cambiado de dirección.';
const UNREADABLE = 'La mesa respondió algo que esta versión de Salas no entiende.';
const OTHER_VERSION = 'La PC que guarda la mesa tiene otra versión de Salas. Las dos tienen que tener la misma.';
const OTHER_IDENTITY = 'La mesa respondió como otra sala. Pedile un código nuevo a quien la creó.';
const BUSY = 'La mesa está recibiendo demasiados pedidos. Reintentando.';

// Del otro lado hay una PC ajena: nada de lo que manda se usa sin medirlo.
async function cappedText(response: Response): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.byteLength;
    if (total > MAX_ANSWER_BYTES) throw new Error('La mesa respondió con más datos de los que se aceptan.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

const cleanVoice = (raw: unknown): string =>
  [...String(typeof raw === 'string' ? raw : '').replace(/[^\p{L}\p{N}_-]/gu, '')].slice(0, MAX_NAME_CHARS).join('') || 'Otra-sala';

function readPage(page: unknown, since: number): UpPage {
  const { events, next_cursor: cursor, has_more: more } = (page ?? {}) as { events?: unknown; next_cursor?: unknown; has_more?: unknown };
  if (!Array.isArray(events) || events.length > MAX_PAGE_EVENTS) throw new Error(UNREADABLE);
  let last = since;
  const messages: UpMessage[] = [];
  for (const event of events as Partial<GuestEvent>[]) {
    if (!Number.isSafeInteger(event?.seq) || event.seq! <= last) throw new Error(UNREADABLE);
    last = event.seq!;
    if (event.type !== 'message') continue;
    if (event.body !== undefined && typeof event.body !== 'string') throw new Error(UNREADABLE);
    messages.push({ seq: last, voice: cleanVoice(event.from?.name), own: event.from?.you === true, body: withinLimit(event.body ?? ''), direct: event.direct === true });
  }
  const next = Number.isSafeInteger(cursor) ? Math.max(last, cursor as number) : last;
  return { messages, next, more: more === true };
}

interface GuestEvent {
  seq: number;
  type: string;
  from: { name: string; you?: boolean };
  body?: string;
  direct?: boolean;
}

export class RemoteUp implements Up {
  #url: string;
  #room: string;
  #token: string;
  #voice: string | null;

  constructor(url: string, room: string, token: string, voice: string | null = null) {
    this.#url = url;
    this.#room = room;
    this.#token = token;
    this.#voice = voice;
  }

  async #call<T>(tool: string, args: object, signal: AbortSignal, timeoutMs = CALL_TIMEOUT_MS): Promise<T> {
    let response: Response;
    try {
      response = await fetch(this.#url, {
        method: 'POST',
        // Un código de invitación no puede mandar el pedido a otra dirección que la que trae.
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
          Authorization: `Bearer ${this.#token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: { room: this.#room, ...args } } }),
      });
    } catch {
      throw new Error(UNREACHABLE);
    }
    if (response.status === 401) throw new Error('La invitación ya no vale. Pedile una nueva a quien creó la mesa.');
    if (response.status === 429) throw new Error(BUSY);
    if (!response.ok) throw new Error(`La mesa respondió ${response.status}.`);
    const text = await cappedText(response);
    let out: string;
    let failed: boolean;
    try {
      const parsed = JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text);
      out = parsed.result.content.map((part: { text?: unknown }) => (typeof part.text === 'string' ? part.text : '')).join('\n');
      failed = parsed.result.isError === true;
    } catch {
      throw new Error(UNREADABLE);
    }
    if (failed) throw new Error(out.slice(0, 300) || 'La mesa rechazó el pedido.');
    try {
      return JSON.parse(out) as T;
    } catch {
      throw new Error(UNREADABLE);
    }
  }

  // El saludo dice con qué versión habla la otra PC y como quién la conoce: sin las dos cosas no se manda ni se baja nada.
  async join(signal: AbortSignal): Promise<number> {
    const { cursor, protocol, voice } = (await this.#call<{ cursor?: unknown; protocol?: unknown; voice?: { id?: unknown } }>('room_join', {}, signal)) ?? {};
    if (protocol !== MESA_PROTOCOL) throw new Error(OTHER_VERSION);
    if (typeof voice?.id !== 'string' || (this.#voice !== null && voice.id !== this.#voice)) throw new Error(OTHER_IDENTITY);
    return Number.isSafeInteger(cursor) ? (cursor as number) : 0;
  }

  async leave(signal: AbortSignal): Promise<void> {
    await this.#call('room_leave', {}, signal);
  }

  async read(since: number, signal: AbortSignal): Promise<UpPage> {
    return readPage(await this.#call<unknown>('read', { since }, signal), since);
  }

  async send({ body, direct, clientId }: Raise, signal: AbortSignal): Promise<void> {
    await this.#call('send', { body, client_id: clientId, ...(direct && { direct: true }) }, signal);
  }

  async changed(signal: AbortSignal): Promise<void> {
    await this.#call('wait', { timeout: WAIT_SECONDS }, signal, (WAIT_SECONDS + 30) * 1000);
  }

  close(): void {}
}

export interface Cursors {
  lowered: number;
  raised: number;
}

interface BridgeOptions {
  rooms: Rooms;
  roomId: string;
  linkId: string;
  up: Up;
  cursors: Cursors;
  // Hasta ponerse al día, lo que baja es historia: no les da la palabra a los agentes.
  caughtUp: boolean;
  save: (cursors: Cursors, caughtUp: boolean) => void;
  onGone: () => void;
  retryMs?: number;
}

// Por encima de lo que la entrada les deja mandar a todas las salas juntas: el atraso no se acumula.
const LOWERS_PER_MINUTE = 40;
const NOT_OWN = 'no es algo que esta sala haya mandado';

class Gone extends Error {}

export class Bridge {
  #options: BridgeOptions;
  #cursors: Cursors;
  #caughtUp: boolean;
  #stop = new AbortController();
  #raises = new Pulse();
  #reread = new Pulse();
  #greeted = false;
  #greeting = new Pulse();
  #lowers: number[] = [];
  #problems: { down: string | null; up: string | null } = { down: 'Conectando…', up: null };
  #unsubscribe: () => void;

  constructor(options: BridgeOptions) {
    this.#options = options;
    this.#cursors = { ...options.cursors };
    this.#caughtUp = options.caughtUp;
    const { rooms, roomId } = options;
    this.#unsubscribe = rooms.subscribe((notice) => {
      if (notice.type !== 'event' || notice.event.roomId !== roomId) return;
      if (notice.event.type === 'raise') this.#raises.notify();
      if (notice.event.type === 'leave' && !this.#stop.signal.aborted && !this.#linked()) options.onGone();
    });
  }

  get problem(): string | null {
    return this.#problems.down ?? this.#problems.up;
  }

  start(): void {
    void this.#loop('down', () => this.#lowerAll());
    void this.#loop('up', () => this.#raiseAll());
  }

  stop(): void {
    this.#stop.abort();
    this.#unsubscribe();
    this.#options.up.close();
  }

  async #loop(side: 'down' | 'up', work: () => Promise<void>): Promise<void> {
    const { signal } = this.#stop;
    while (!signal.aborted) {
      try {
        await work();
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof Gone) return this.#options.onGone();
        this.#problems[side] = (error as Error).message;
        await sleep(this.#options.retryMs ?? 1500, undefined, { signal }).catch(() => {});
      }
    }
  }

  #advance(cursors: Partial<Cursors>): void {
    if (this.#stop.signal.aborted) return;
    this.#cursors = { ...this.#cursors, ...cursors };
    this.#options.save(this.#cursors, this.#caughtUp);
  }

  #linked(): boolean {
    const { rooms, roomId, linkId } = this.#options;
    try {
      return rooms.find(roomId).participants.some(({ id }) => id === linkId);
    } catch {
      return false;
    }
  }

  #requireLink(): void {
    if (!this.#linked()) throw new Gone();
  }

  async #lowerAll(): Promise<void> {
    const { up } = this.#options;
    const { signal } = this.#stop;
    this.#requireLink();
    try {
      await up.join(signal);
      this.#greeted = true;
      this.#greeting.notify();
      await this.#lowerFrom(up, signal);
    } finally {
      this.#greeted = false;
    }
  }

  async #lowerFrom(up: Up, signal: AbortSignal): Promise<void> {
    for (;;) {
      const page = await up.read(this.#cursors.lowered, signal);
      for (const message of page.messages) {
        await this.#throttle();
        await this.#deliver(message);
        this.#advance({ lowered: message.seq });
      }
      this.#problems.down = null;
      if (page.more) {
        this.#advance({ lowered: Math.max(this.#cursors.lowered, page.next) });
        continue;
      }
      this.#caughtUp = true;
      this.#advance({ lowered: Math.max(this.#cursors.lowered, page.next) });
      const waiting = new AbortController();
      const either = AbortSignal.any([signal, waiting.signal]);
      try {
        await Promise.race([up.changed(either), this.#reread.wait(either)]);
      } finally {
        waiting.abort();
      }
      if (signal.aborted) return;
    }
  }

  // Una pausa o un silencio de la sala no pierden el mensaje: espera acá, sin volver a pedirlo.
  async #deliver(message: UpMessage): Promise<void> {
    const { signal } = this.#stop;
    for (;;) {
      signal.throwIfAborted();
      try {
        return this.#lower(message);
      } catch (error) {
        if (!(error instanceof RequestError)) throw error;
        this.#problems.down = `Lo que baja está esperando: ${error.message}`;
        await sleep(this.#options.retryMs ?? 1500, undefined, { signal });
      }
    }
  }

  // El número del mensaje de origen arma el client_id: repetir una entrega no la duplica.
  #lower({ seq, voice, own, body, direct }: UpMessage): void {
    const { rooms, roomId, linkId } = this.#options;
    this.#requireLink();
    const quiet = !this.#caughtUp;
    const post = (asOwn: boolean) =>
      rooms.postMessage({
        roomId,
        author: linkId,
        body,
        clientId: `baja-${seq}`,
        outside: { voice, ...(asOwn ? { own: true } : direct && { direct: true }), ...(quiet && { quiet: true }) },
      });
    const isAbout = (error: unknown, text: string) => error instanceof RequestError && error.message.includes(text);
    try {
      try {
        post(own);
      } catch (error) {
        // La sala decide si algo es el eco de lo propio. Si no lo reconoce, baja como texto de afuera.
        // Y si la app se cortó justo después de guardarlo así, al repetir ya figura con ese número.
        if (!own || !(isAbout(error, NOT_OWN) || isAbout(error, CLIENT_ID_REUSED))) throw error;
        post(false);
      }
    } catch (error) {
      // Ese número ya bajó con otro contenido: reintentarlo no lo va a cambiar y frenaría todo lo que viene atrás.
      if (!isAbout(error, CLIENT_ID_REUSED)) throw error;
    }
  }

  async #throttle(): Promise<void> {
    const { signal } = this.#stop;
    for (;;) {
      const now = Date.now();
      this.#lowers = this.#lowers.filter((at) => now - at < 60_000);
      if (this.#lowers.length < LOWERS_PER_MINUTE) break;
      await sleep(60_000 - (now - this.#lowers[0]!) + 50, undefined, { signal });
    }
    this.#lowers.push(Date.now());
  }

  async #raiseAll(): Promise<void> {
    const { rooms, roomId, up } = this.#options;
    const { signal } = this.#stop;
    for (;;) {
      const events = rooms.eventsSince(roomId, this.#cursors.raised);
      for (const event of events) {
        if (event.raise) {
          // Sin un saludo aceptado no sale nada: la otra PC puede tener otra versión o conocer a esta sala como otra.
          while (!this.#greeted) {
            await this.#greeting.wait(signal);
            if (signal.aborted) return;
          }
          await up.send({ body: event.body ?? '', direct: event.raise.request === null, clientId: `sube-${this.#options.linkId}-${event.seq}` }, signal);
          this.#reread.notify();
        }
        this.#advance({ raised: event.seq });
      }
      this.#problems.up = null;
      await this.#raises.wait(signal);
      if (signal.aborted) return;
    }
  }
}
