import { nameKey } from '../shared/names.ts';
import type { Participant } from '../shared/types.ts';

export interface Completion {
  // Desde dónde hasta dónde va la mención a medio escribir, con el @.
  start: number;
  end: number;
  options: Participant[];
}

// El mismo comienzo que reconoce una mención: en un correo o en @types/node no se completa nada.
const TYPING = /(?<![\p{L}\p{N}_@.\\-])@([\p{L}\p{N}_-]*)$/u;
const GOES_ON = /^(?:[\p{L}\p{N}_-]|\/[\p{L}\p{N}])/u;

export function completionAt(text: string, caret: number, agents: Participant[]): Completion | null {
  const typed = TYPING.exec(text.slice(0, caret));
  if (!typed || GOES_ON.test(text.slice(caret))) return null;
  const key = nameKey(typed[1]!);
  const options = agents
    .filter(({ name }) => nameKey(name).startsWith(key))
    .sort((one, other) => Number(nameKey(other.name) === key) - Number(nameKey(one.name) === key));
  if (options.length === 0 || (options.length === 1 && nameKey(options[0]!.name) === key)) return null;
  return { start: typed.index, end: caret, options };
}

export function complete(text: string, { start, end }: Completion, name: string): { text: string; caret: number } {
  const mention = `${text.slice(0, start)}@${name}`;
  const rest = text.slice(end).replace(/^(?=\n|$)/, ' ');
  return { text: mention + rest, caret: mention.length + (rest.startsWith(' ') ? 1 : 0) };
}
