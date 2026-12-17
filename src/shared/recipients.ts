import { ADAPTERS } from './adapters.ts';
import { mentionedKeys, nameKey } from './names.ts';
import type { Participant, Room } from './types.ts';

type Audience = Pick<Room, 'participants' | 'rules'>;
type Summons = { author: string; mentions: string[]; blind: boolean };

// Sobre el texto completo: hoy una mención dentro de un bloque de código también convoca.
export function mentionedIds(participants: Participant[], body: string): string[] {
  const keys = mentionedKeys(body);
  return participants.filter(({ name }) => keys.includes(nameKey(name))).map(({ id }) => id);
}

// A quién convoca un mensaje normal. En una ronda a ciegas, a nadie: de eso se ocupa blindAgents.
export function calledBy({ participants, rules }: Audience, { author, mentions, blind }: Summons): string[] {
  if (blind) return [];
  const fromPerson = participants.some(({ id, adapter }) => id === author && adapter === 'human');
  const forEveryone = fromPerson && rules.responders === 'all' && mentions.length === 0;
  return participants
    .filter(({ id, adapter, muted }) => adapter !== 'human' && id !== author && !muted && (forEveryone || mentions.includes(id)))
    .map(({ id }) => id);
}

// Quiénes responden una ronda a ciegas: solo los que lanza la app.
export function blindAgents(participants: Participant[], mentions: string[]): string[] {
  return participants
    .filter(({ id, adapter, muted }) => Object.hasOwn(ADAPTERS, adapter) && !muted && (mentions.length === 0 || mentions.includes(id)))
    .map(({ id }) => id);
}

// Para los botones que mencionan: descarta lo que solo repetiría menciones que el texto ya tiene.
export function newMentions(body: string, texts: string[]): string[] {
  const seen = new Set(mentionedKeys(body));
  return texts.filter((text) => {
    const keys = mentionedKeys(text);
    if (keys.length > 0 && keys.every((key) => seen.has(key))) return false;
    for (const key of keys) seen.add(key);
    return true;
  });
}

// Para el compositor: a quiénes les va a llegar lo que la persona está escribiendo.
export function recipientsOf(room: Audience, body: string, blind: boolean): string[] {
  const author = room.participants.find(({ adapter }) => adapter === 'human')!.id;
  const mentions = mentionedIds(room.participants, body).filter((id) => id !== author);
  return blind ? blindAgents(room.participants, mentions) : calledBy(room, { author, mentions, blind });
}
