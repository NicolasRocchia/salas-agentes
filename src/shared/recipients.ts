import { ADAPTERS } from './adapters.ts';
import { mentionedKeys, nameKey } from './names.ts';
import type { Participant, Room } from './types.ts';

type Audience = Pick<Room, 'participants' | 'rules'>;
type Summons = { author: string; mentions: string[]; blind: boolean };
type Applied = Pick<Room, 'participants' | 'editor' | 'paused' | 'status' | 'rules' | 'roundMessages' | 'blind'>;
export type EditorAfter = 'muted' | 'waits' | 'paused' | 'called';

export function mentionedIds(participants: Participant[], body: string): string[] {
  const keys = mentionedKeys(body);
  return participants.filter(({ name }) => keys.includes(nameKey(name))).map(({ id }) => id);
}

// A quién convoca un mensaje normal. En una ronda a ciegas, a nadie: de eso se ocupa blindAgents.
export function calledBy({ participants, rules }: Audience, { author, mentions, blind }: Summons): string[] {
  if (blind) return [];
  const sender = participants.find(({ id }) => id === author);
  const namesAgent = participants.some(({ id, adapter, convenes }) => adapter !== 'human' && !convenes && mentions.includes(id));
  const forEveryone = (sender?.adapter === 'human' || sender?.convenes === true) && rules.responders === 'all' && !namesAgent;
  // A un invitado le llega todo, también en silencio. Lo que escribe da la palabra solo si el dueño de la sala se lo permitió, y nunca con una mención.
  const calls = ({ id, guest, muted }: Participant) => guest || (!muted && (forEveryone || (!sender?.guest && mentions.includes(id))));
  return participants
    .filter((participant) => participant.adapter !== 'human' && participant.id !== author && calls(participant))
    .map(({ id }) => id);
}

export const roundIsFull = ({ rules, roundMessages }: Pick<Room, 'rules' | 'roundMessages'>) =>
  !rules.unlimited && roundMessages >= rules.maxAgentMessagesPerRound;

// Aplicar no cuenta como un mensaje de la persona: no abre una ronda ni saca a la sala de una pausa, una detención o el tope.
export function calledByApplying(room: Applied): { called: Participant | null; editor: { name: string; state: EditorAfter } | null } {
  const editor = room.participants.find(({ id }) => id === room.editor);
  if (!editor) return { called: null, editor: null };
  const { name } = editor;
  if (editor.muted) return { called: null, editor: { name, state: 'muted' } };
  if (room.blind || room.status === 'stopped' || room.status === 'limit' || roundIsFull(room)) {
    return { called: null, editor: { name, state: 'waits' } };
  }
  return { called: editor, editor: { name, state: room.paused ? 'paused' : 'called' } };
}

// Quiénes responden una ronda a ciegas: solo los que lanza la app.
export function blindAgents(participants: Participant[], mentions: string[]): string[] {
  return participants
    .filter(({ id, adapter, muted }) => Object.hasOwn(ADAPTERS, adapter) && !muted && (mentions.length === 0 || mentions.includes(id)))
    .map(({ id }) => id);
}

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
