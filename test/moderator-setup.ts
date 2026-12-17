import type { TestContext } from 'node:test';
import type { AdapterEvent, AgentAdapter, Detection, TurnRequest, TurnResult } from '../src/server/adapters/adapter.ts';
import { startApp, until } from './helpers.ts';

export type Json = Record<string, any>;
type Script = (turn: FakeTurn) => Promise<Partial<TurnResult> | void>;

const OK: TurnResult = { ok: true, exitCode: 0 };

export class FakeTurn {
  readonly request: TurnRequest;
  readonly signal: AbortSignal;

  constructor(request: TurnRequest, signal: AbortSignal) {
    this.request = request;
    this.signal = signal;
  }

  async call(tool: string, args: Json): Promise<Json> {
    const response = await fetch(this.request.mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-11-25',
        Authorization: `Bearer ${this.request.token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    });
    if (response.status !== 200) return { status: response.status };
    const text = await response.text();
    const { content, isError } = JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text).result;
    if (isError) return { error: content[0].text };
    return content[0].type === 'image' ? { image: content[0] } : JSON.parse(content[0].text);
  }

  say(body: string) {
    return this.call('send', { body });
  }

  aborted(): Promise<void> {
    return new Promise((resolve) => {
      if (this.signal.aborted) resolve();
      else this.signal.addEventListener('abort', () => resolve());
    });
  }
}

export class FakeAdapter implements AgentAdapter {
  readonly id: string;
  inactivityTimeoutMs = 60_000;
  readonly turns: FakeTurn[] = [];
  readonly scripts: Script[] = [];
  beat: number | null = null;

  constructor(id = 'claude-code') {
    this.id = id;
  }

  async detect(): Promise<Detection> {
    return { ok: true, version: '1' };
  }

  async *run(request: TurnRequest, signal: AbortSignal): AsyncGenerator<AdapterEvent> {
    const turn = new FakeTurn(request, signal);
    this.turns.push(turn);
    yield { type: 'launched', command: 'falso' };
    const script = this.scripts.shift() ?? ((current) => current.say('listo').then(() => {}));
    const work = script(turn).then((result) => ({ ...OK, ...result }));
    while (this.beat !== null) {
      const pause = new Promise<null>((resolve) => setTimeout(resolve, this.beat!, null));
      if (await Promise.race([work, pause])) break;
      yield { type: 'activity' };
    }
    const result = await work;
    if (!result.sessionLost) yield { type: 'session', sessionId: request.sessionId ?? 'sesion-1' };
    yield { type: 'result', result };
  }
}

export async function setUp(t: TestContext, windowKey?: string) {
  const adapter = new FakeAdapter();
  const codex = new FakeAdapter('codex');
  const started = await startApp(t, [], [adapter, codex], windowKey);
  const { rooms, agents, db } = started;
  const room = rooms.create('Pruebas');
  // Estos tests convocan con menciones; la regla inicial se prueba aparte.
  db.prepare('UPDATE rooms SET rules = ? WHERE id = ?').run(JSON.stringify({ ...room.rules, responders: 'mentioned' }), room.id);
  const addAgent = (name: string, roomId = room.id, adapterId = 'claude-code') => {
    const id = agents.ensureManaged(name, adapterId, 'haiku');
    rooms.join(roomId, id);
    return id;
  };
  const say = (body: string, roomId = room.id) =>
    rooms.postMessage({ roomId, author: 'human', body, clientId: crypto.randomUUID() }).event;
  const events = (type: string) => rooms.eventsSince(room.id, 0).filter((event) => event.type === type);
  const replies = () => events('message').filter((event) => event.author !== 'human').map((event) => event.body);
  const status = () => rooms.find(room.id).status;
  const ended = (count: number) => until(() => events('turn_end').length === count);
  const setRule = (rule: string, value: number) =>
    db.prepare('UPDATE rooms SET rules = json_set(rules, ?, ?)').run(`$.${rule}`, value);
  return { ...started, adapter, codex, room, addAgent, say, events, replies, status, ended, setRule };
}
