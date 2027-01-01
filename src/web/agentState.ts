import { ADAPTERS, type AdapterId, type AdapterInfo } from '../shared/adapters.ts';
import { displayFormats } from '../shared/formats.ts';
import { documentLanguage, texts } from '../shared/texts/index.ts';
import type { Participant, Room } from '../shared/types.ts';
import { describePresence, describeSilence, isInactive } from './presence.ts';

const isNamedAfter = (name: string, { agentName }: AdapterInfo) => name.toLowerCase().startsWith(agentName.toLowerCase());

function describeWait({ queue, run, rules }: Room, agentId: string): string {
  const { state } = texts().agents;
  const position = queue.indexOf(agentId);
  if (position === 0) return state.first;
  if (position > 0) return state.queued;
  if (run?.state === 'pending' && run.requestedBy === agentId) return state.permit;
  return rules.responders === 'all' ? state.startsOnTurn : state.startsOnMention;
}

export function describeAgent(room: Room, { id, name, adapter, muted, presence, guest, convenes }: Participant, now: number): string {
  const t = texts().agents;
  const info = Object.hasOwn(ADAPTERS, adapter) ? ADAPTERS[adapter as AdapterId] : null;
  const origin = info ? !isNamedAfter(name, info) && info.label : !guest ? t.external : convenes ? t.guestConvenes : t.guest;
  const idle = info ? describeWait(room, id) : convenes || !presence ? null : describePresence(presence, now);
  const state = room.turn?.agentId === id ? t.state.thinking : muted ? t.state.muted : idle;
  return [origin, room.editor === id && t.editsRepo, state].filter(Boolean).join('. ');
}

// Solo se sabe de quien se conectó por su cuenta: a los demás los inicia la app, y la mesa llega por su puente.
export const isMissing = ({ archived }: Pick<Room, 'archived'>, { adapter, muted, convenes, presence }: Participant, now: number): boolean =>
  !archived && !Object.hasOwn(ADAPTERS, adapter) && !muted && !convenes && presence !== undefined && isInactive(presence, now);

// Primero quien falta: en una ventana angosta el final no se lee.
export function describeNames(room: Pick<Room, 'archived'>, agents: Participant[], now: number): string {
  const { withState, chip } = texts().agents;
  const missing = agents.filter((agent) => isMissing(room, agent, now));
  const present = agents.filter((agent) => !missing.includes(agent));
  return displayFormats().list([...missing.map(({ name }) => withState({ name, state: chip.missing })), ...present.map(({ name }) => name)]);
}

export function describeCount(room: Pick<Room, 'archived'>, agents: Participant[], now: number): string {
  const t = texts().agents;
  const count = agents.length;
  const [first, ...others] = agents.filter((agent) => isMissing(room, agent, now));
  if (!first) return t.counted({ count, names: agents.map(({ name }) => name) });
  if (others.length > 0) return t.countedMissing({ count, missing: t.missing.several({ count: others.length + 1 }) });
  const { name, presence } = first;
  const span = describeSilence(presence!, now);
  return t.countedMissing({ count, missing: span === null ? t.missing.oneSinceOpening({ name }) : t.missing.one({ name, span }) });
}

export interface AgentChip {
  tag: string | null;
  // away: no participa ahora, porque está en silencio o porque se conectó por su cuenta y no escucha.
  dot: 'on' | 'away' | 'thinking';
}

// Una sola palabra por agente, la que más cambia lo que va a pasar. El detalle está en la lista.
export function chipOf(room: Pick<Room, 'turn' | 'queue' | 'run' | 'editor' | 'archived'>, agent: Participant, now: number): AgentChip {
  const { turn, queue, run, editor } = room;
  const { id, adapter, muted, presence, convenes } = agent;
  const { chip } = texts().agents;
  if (turn?.agentId === id) return { tag: chip.thinking, dot: 'thinking' };
  // La mesa llega por el puente de la app, que no deja una espera como la de quien se conectó por su cuenta.
  const listens = Object.hasOwn(ADAPTERS, adapter) || convenes === true || presence?.waiting === true;
  const dot = muted || !listens ? 'away' : 'on';
  if (muted) return { tag: chip.muted, dot };
  const position = queue.indexOf(id);
  if (position !== -1) return { tag: position === 0 ? chip.next : chip.queued, dot };
  if (run?.state === 'pending' && run.requestedBy === id) return { tag: chip.permit, dot };
  if (isMissing(room, agent, now)) return { tag: chip.missing, dot };
  return { tag: editor === id ? chip.edits : null, dot };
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
