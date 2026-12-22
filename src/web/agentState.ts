import { ADAPTERS, type AdapterId, type AdapterInfo } from '../shared/adapters.ts';
import type { Participant, Room } from '../shared/types.ts';
import { describePresence } from './presence.ts';

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

const isNamedAfter = (name: string, { agentName }: AdapterInfo) => name.toLowerCase().startsWith(agentName.toLowerCase());

function describeWait({ queue, run, rules }: Room, agentId: string): string {
  const position = queue.indexOf(agentId);
  if (position === 0) return 'Primero en la cola';
  if (position > 0) return 'En cola';
  if (run?.state === 'pending' && run.requestedBy === agentId) return 'Espera tu permiso';
  return rules.responders === 'all' ? 'En espera' : 'Esperando mención';
}

export function describeAgent(room: Room, { id, name, adapter, muted, presence, guest, convenes }: Participant, now: number): string {
  const info = Object.hasOwn(ADAPTERS, adapter) ? ADAPTERS[adapter as AdapterId] : null;
  const origin = info ? !isNamedAfter(name, info) && info.label : guest ? `Invitado de otra sala. Lee todo lo que se escribe acá${convenes ? ' y puede darles la palabra a tus agentes' : ''}` : 'Conectado por su cuenta';
  const idle = info ? describeWait(room, id) : convenes ? null : presence ? describePresence(presence, now) : 'Sin escuchar';
  const state = room.turn?.agentId === id ? 'Pensando' : muted ? 'En silencio' : idle;
  return [origin, room.editor === id && 'Edita el repo', state].filter(Boolean).join('. ');
}

export interface AgentChip {
  tag: string | null;
  // away: no participa ahora, porque está en silencio o porque se conectó por su cuenta y no escucha.
  dot: 'on' | 'away' | 'thinking';
}

// Una sola palabra por agente, la que más cambia lo que va a pasar. El detalle está en la lista.
export function chipOf({ turn, queue, run, editor }: Pick<Room, 'turn' | 'queue' | 'run' | 'editor'>, { id, adapter, muted, presence, convenes }: Participant): AgentChip {
  if (turn?.agentId === id) return { tag: 'pensando', dot: 'thinking' };
  // La mesa llega por el puente de la app, que no deja una espera como la de quien se conectó por su cuenta.
  const listens = Object.hasOwn(ADAPTERS, adapter) || convenes === true || presence?.waiting === true;
  const dot = muted || !listens ? 'away' : 'on';
  if (muted) return { tag: 'en silencio', dot };
  const position = queue.indexOf(id);
  if (position !== -1) return { tag: position === 0 ? 'sigue' : 'en cola', dot };
  if (run?.state === 'pending' && run.requestedBy === id) return { tag: 'espera tu permiso', dot };
  if (editor === id) return { tag: 'edita', dot };
  return { tag: listens ? null : 'sin escuchar', dot };
}

export function describeRemoval({ turn, run, editor }: Room, { id, adapter, guest }: Participant): string {
  const effects = listFormat.format([
    ...(turn?.agentId === id ? ['se corta su turno'] : []),
    ...(run?.state === 'running' && run.requestedBy === id ? ['se corta el comando que pidió'] : []),
    ...(editor === id ? ['deja de editar el repo'] : []),
  ]);
  const later = guest
    ? 'No puede volver a entrar con la misma credencial.'
    : adapter === 'external'
      ? 'Puede volver a entrar: lo que lo frena es silenciarlo.'
      : 'Si lo volvés a sumar, empieza una conversación nueva.';
  return effects ? `${effects[0]!.toUpperCase()}${effects.slice(1)}. ${later}` : later;
}
