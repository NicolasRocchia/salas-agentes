import { mentionedKeys, nameKey } from '../shared/names.ts';
import { newMentions } from '../shared/recipients.ts';
import { texts } from '../shared/texts/index.ts';

// Lo que otra parte de la pantalla deja escrito en el campo: una mención, o un ajuste para un archivo.
export type Prepared = { mention: string } | { name: string; path: string };

export function prepare(draft: string, item: Prepared): string {
  if ('mention' in item) {
    if (newMentions(draft, [item.mention]).length === 0) return draft;
    return `${draft}${draft && !/\s$/.test(draft) ? ' ' : ''}${item.mention} `;
  }
  const named = mentionedKeys(draft).includes(nameKey(item.name));
  const file = `\`${item.path}\`: `;
  if (named && draft.endsWith(file)) return draft;
  const { inFile, inFileFor } = texts().composer;
  const request = named ? inFile({ file }) : inFileFor({ name: item.name, file });
  return draft.trim() === '' ? request : `${draft.trimEnd()}\n${request}`;
}
