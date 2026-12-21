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
  const idle = info ? describeWait(room, id) : presence ? describePresence(presence, now) : 'Sin escuchar';
  const state = room.turn?.agentId === id ? 'Pensando' : muted ? 'En silencio' : idle;
  return [origin, room.editor === id && 'Edita el repo', state].filter(Boolean).join('. ');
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
