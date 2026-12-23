import { ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import type { FirstRoom } from '../shared/types.ts';
import type { Agents } from './agents.ts';
import { refusal, RequestError, type ErrorCode } from './errors.ts';
import type { Moderator } from './moderator.ts';
import type { Rooms } from './rooms.ts';

const MAX_AGE = 10 * 60_000;
const MAX_ATTEMPTS = 256;
const LOGGED_OUT = { 'claude-code': 'claude_code_logged_out', codex: 'codex_logged_out' } as const satisfies Record<AdapterId, ErrorCode>;

interface Attempt {
  signature: string;
  at: number;
  settled: boolean;
  created: Promise<{ roomId: string; agentId: string }>;
}

export type CreateFirstRoom = (clientId: string, name: string, adapter: AdapterId) => Promise<FirstRoom>;

export function createFirstRoom(agents: Agents, rooms: Rooms, moderator: Moderator): CreateFirstRoom {
  const attempts = new Map<string, Attempt>();

  const create = async (name: string, adapter: AdapterId) => {
    const { agentName, initialModel } = ADAPTERS[adapter];
    const status = await moderator.describeAdapter(adapter, false);
    if (!status.ok) throw new RequestError(409, status.problem);
    if (status.loggedIn === false) throw refusal(409, LOGGED_OUT[adapter]);
    if (moderator.closing) throw new RequestError(409, 'Salas se está cerrando.');
    let agentId = '';
    const room = rooms.create(name, () => (agentId = agents.insertManaged(agentName, adapter, initialModel).id));
    return { roomId: room.id, agentId };
  };

  return async (clientId, name, adapter) => {
    const now = Date.now();
    for (const [id, { at, settled }] of attempts) if (settled && now - at > MAX_AGE) attempts.delete(id);
    const signature = JSON.stringify([name, adapter]);
    let attempt = attempts.get(clientId);
    if (attempt && attempt.signature !== signature) throw new RequestError(409, 'Ese intento corresponde a otra sala.');
    if (!attempt) {
      if (attempts.size >= MAX_ATTEMPTS) throw new RequestError(429, 'Hay demasiados intentos recientes. Esperá un momento.');
      const fresh: Attempt = { signature, at: now, settled: false, created: create(name, adapter) };
      attempts.set(clientId, fresh);
      // Un fallo no creó nada: se olvida para que la misma clave pueda reintentar.
      void fresh.created.then(
        () => (fresh.settled = true),
        () => {
          if (attempts.get(clientId) === fresh) attempts.delete(clientId);
        },
      );
      attempt = fresh;
    }
    const { roomId, agentId } = await attempt.created;
    return { room: rooms.find(roomId), agentName: agents.nameOf(agentId) };
  };
}
