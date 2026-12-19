import type { Element, ElementContent, Root } from 'hast';
import { mentionParts, nameKey } from '../shared/names.ts';
import type { Participant } from '../shared/types.ts';

export type Mentionable = ReadonlyMap<string, { color: string | null; you: boolean }>;

export function mentionable(people: Pick<Participant, 'name' | 'adapter' | 'color'>[]): Mentionable {
  return new Map(people.map(({ name, adapter, color }) => [nameKey(name), { color, you: adapter === 'human' }]));
}

const UNTOUCHED = new Set(['code', 'pre', 'a']);
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function paint(children: ElementContent[], people: Mentionable): ElementContent[] {
  return children.flatMap((child): ElementContent[] => {
    if (child.type === 'element') {
      if (!UNTOUCHED.has(child.tagName)) child.children = paint(child.children, people);
      return [child];
    }
    if (child.type !== 'text') return [child];
    return mentionParts(child.value).map(({ text, key }): ElementContent => {
      const person = key === undefined ? undefined : people.get(key);
      if (!person) return { type: 'text', value: text };
      const mention: Element = {
        type: 'element',
        tagName: 'span',
        properties: person.you
          ? { className: ['mention', 'you'] }
          : { className: ['mention'], ...(HEX_COLOR.test(person.color ?? '') && { style: `color: ${person.color}` }) },
        children: [{ type: 'text', value: text }],
      };
      return mention;
    });
  });
}

export const colorMentions = (people: Mentionable) => (tree: Root) => {
  tree.children = paint(tree.children as ElementContent[], people) as Root['children'];
};
