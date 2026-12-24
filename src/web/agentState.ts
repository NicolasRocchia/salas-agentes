import { ADAPTERS, type AdapterId, type AdapterInfo } from '../shared/adapters.ts';
import { documentLanguage, texts } from '../shared/texts/index.ts';
import type { Participant, Room } from '../shared/types.ts';
import { describePresence } from './presence.ts';

const isNamedAfter = (name: string, { agentName }: AdapterInfo) => name.toLowerCase().startsWith(agentName.toLowerCase());

function describeWait({ queue, run, rules }: Room, agentId: string): string {
  const { state } = texts().agents;
  const position = queue.indexOf(agentId);
  if (position === 0) return state.first;
  if (position > 0) return state.queued;
  if (run?.state === 'pending' && run.requestedBy === agentId) return state.permit;
  return rules.responders === 'all' ? state.waiting : state.waitingMention;
}

export function describeAgent(room: Room, { id, name, adapter, muted, presence, guest, convenes }: Participant, now: number): string {
  const t = texts().agents;
  const info = Object.hasOwn(ADAPTERS, adapter) ? ADAPTERS[adapter as AdapterId] : null;
  const origin = info ? !isNamedAfter(name, info) && info.label : !guest ? t.external : convenes ? t.guestConvenes : t.guest;
  const idle = info ? describeWait(room, id) : convenes ? null : presence ? describePresence(presence, now) : t.state.away;
  const state = room.turn?.agentId === id ? t.state.thinking : muted ? t.state.muted : idle;
  return [origin, room.editor === id && t.editsRepo, state].filter(Boolean).join('. ');
}

export interface AgentChip {
  tag: string | null;
  // away: no participa ahora, porque está en silencio o porque se conectó por su cuenta y no escucha.
  dot: 'on' | 'away' | 'thinking';
}

// Una sola palabra por agente, la que más cambia lo que va a pasar. El detalle está en la lista.
export function chipOf({ turn, queue, run, editor }: Pick<Room, 'turn' | 'queue' | 'run' | 'editor'>, { id, adapter, muted, presence, convenes }: Participant): AgentChip {
  const { chip } = texts().agents;
  if (turn?.agentId === id) return { tag: chip.thinking, dot: 'thinking' };
  // La mesa llega por el puente de la app, que no deja una espera como la de quien se conectó por su cuenta.
  const listens = Object.hasOwn(ADAPTERS, adapter) || convenes === true || presence?.waiting === true;
  const dot = muted || !listens ? 'away' : 'on';
  if (muted) return { tag: chip.muted, dot };
  const position = queue.indexOf(id);
  if (position !== -1) return { tag: position === 0 ? chip.next : chip.queued, dot };
  if (run?.state === 'pending' && run.requestedBy === id) return { tag: chip.permit, dot };
  if (editor === id) return { tag: chip.edits, dot };
  return { tag: listens ? null : chip.away, dot };
}

const capitalized = (text: string) => text.replace(/^\p{Ll}/u, (letter) => letter.toLocaleUpperCase(documentLanguage()));

export function describeRemoval({ turn, run, editor }: Room, { id, adapter, guest }: Participant): string {
  const t = texts().agents.removal;
  const effects = [
    ...(turn?.agentId === id ? [t.turn] : []),
    ...(run?.state === 'running' && run.requestedBy === id ? [t.run] : []),
    ...(editor === id ? [t.editor] : []),
  ];
  const later = guest ? t.guest : adapter === 'external' ? t.external : t.app;
  return effects.length > 0 ? `${capitalized(t.effects({ count: effects.length, effects }))} ${later}` : later;
}
