import { setTimeout as sleep } from 'node:timers/promises';
import { wholeWithin } from '../shared/formats.ts';
import { MESA_PROTOCOL } from '../shared/network.ts';
import type { Problem } from '../shared/texts/errors/kinds.ts';
import { MAX_NAME_CHARS } from './agents.ts';
import { refusal, relayed, RequestError, type ErrorCode } from './errors.ts';
import { isLineAddress, type Line } from './line.ts';
import { MCP_PATH } from './mcp-route.ts';
import { record } from './recordText.ts';
import { withinLimit, type Rooms } from './rooms.ts';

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
const unreadable = () => refusal(502, 'metasala_unreadable');

// Del otro lado hay una PC ajena: nada de lo que manda se usa sin medirlo.
async function cappedText(body: AsyncIterable<Uint8Array> | null): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body ?? []) {
    total += chunk.byteLength;
    if (total > MAX_ANSWER_BYTES) throw refusal(502, 'metasala_too_much_data');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

const cleanVoice = (raw: unknown): string =>
  [...String(typeof raw === 'string' ? raw : '').replace(/[^\p{L}\p{N}_-]/gu, '')].slice(0, MAX_NAME_CHARS).join('') || record().names.remoteVoice;

function readPage(page: unknown, since: number): UpPage {
  const { events, next_cursor: cursor, has_more: more } = (page ?? {}) as { events?: unknown; next_cursor?: unknown; has_more?: unknown };
  if (!Array.isArray(events) || events.length > MAX_PAGE_EVENTS) throw unreadable();
  let last = since;
  const messages: UpMessage[] = [];
  for (const event of events as Partial<GuestEvent>[]) {
    if (!Number.isSafeInteger(event?.seq) || event.seq! <= last) throw unreadable();
    last = event.seq!;
    if (event.type !== 'message') continue;
    if (event.body !== undefined && typeof event.body !== 'string') throw unreadable();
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
  #line: Line | undefined;

  constructor(url: string, room: string, token: string, voice: string | null = null, line?: Line) {
    this.#url = url;
    this.#line = line;
    this.#room = room;
    this.#token = token;
    this.#voice = voice;
  }

  async #call<T>(tool: string, args: object, signal: AbortSignal, timeoutMs = CALL_TIMEOUT_MS): Promise<T> {
    let status: number;
    let text: string;
    try {
      const response = await this.#post(
        {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
          Authorization: `Bearer ${this.#token}`,
        },
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: { room: this.#room, ...args } } }),
        AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      );
      status = response.status;
      text = await cappedText(response.body);
    } catch (error) {
      throw error instanceof RequestError ? error : refusal(502, 'metasala_unreachable');
    }
    if (status === 401) throw refusal(502, 'metasala_invitation_expired');
    if (status === 429) throw refusal(502, 'metasala_busy');
    // De acá para arriba contesta lo que hay en el medio, que no llegó a la otra PC. Cloudflare usa 530 con el túnel caído.
    if (status >= 502) throw refusal(502, 'metasala_unreachable');
    if (status < 200 || status > 299) throw refusal(502, 'metasala_answered_status', { status });
    let out: string;
    let failed: boolean;
    try {
      const parsed = JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text);
      out = parsed.result.content.map((part: { text?: unknown }) => (typeof part.text === 'string' ? part.text : '')).join('\n');
      failed = parsed.result.isError === true;
    } catch {
      throw unreadable();
    }
    // Lo que explica la otra PC llega escrito y sin código: se muestra como vino.
    if (failed) throw out ? relayed(502, wholeWithin(out, 300)) : refusal(502, 'metasala_refused');
    try {
      return JSON.parse(out) as T;
    } catch {
      throw unreadable();
    }
  }

  #post(headers: Record<string, string>, body: string, signal: AbortSignal): Promise<{ status: number; body: AsyncIterable<Uint8Array> | null }> {
    if (this.#line && isLineAddress(this.#url)) return this.#line.post(this.#url, MCP_PATH, headers, body, signal);
    // Un código de invitación no puede mandar el pedido a otra dirección que la que trae.
    return fetch(this.#url, { method: 'POST', redirect: 'error', signal, headers, body });
  }

  // El saludo dice con qué versión habla la otra PC y como quién la conoce: sin las dos cosas no se manda ni se baja nada.
  async join(signal: AbortSignal): Promise<number> {
    const { cursor, protocol, voice } = (await this.#call<{ cursor?: unknown; protocol?: unknown; voice?: { id?: unknown } }>('room_join', {}, signal)) ?? {};
    if (protocol !== MESA_PROTOCOL) throw refusal(502, 'metasala_other_version');
    if (typeof voice?.id !== 'string' || (this.#voice !== null && voice.id !== this.#voice)) throw refusal(502, 'metasala_other_identity');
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
  #problems: { down: Problem | null; up: Problem | null } = { down: refusal(503, 'metasala_connecting').problem, up: null };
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

  get problem(): Problem | null {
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
        this.#problems[side] = error instanceof RequestError ? error.problem : { message: (error as Error).message };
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
        this.#problems.down = refusal(error.statusCode, 'metasala_lower_waiting', { reason: error }).problem;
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
    const isAbout = (error: unknown, code: ErrorCode) => error instanceof RequestError && error.code === code;
    try {
      try {
        post(own);
      } catch (error) {
        // La sala decide si algo es el eco de lo propio. Si no lo reconoce, baja como texto de afuera.
        // Y si la app se cortó justo después de guardarlo así, al repetir ya figura con ese número.
        if (!own || !(isAbout(error, 'not_own') || isAbout(error, 'client_id_reused'))) throw error;
        post(false);
      }
    } catch (error) {
      // Ese número ya bajó con otro contenido: reintentarlo no lo va a cambiar y frenaría todo lo que viene atrás.
      if (!isAbout(error, 'client_id_reused')) throw error;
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
