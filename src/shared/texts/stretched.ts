import { HOLE, isForms, type Catalog, type Message } from './write.ts';

const GROWTH = 0.4;
const VOWEL = /[aeiouáéíóú]/i;

function marked(message: string): string {
  const pieces = message.split(HOLE);
  const literal = pieces.filter((_, index) => index % 2 === 0).join('');
  let missing = Math.ceil(literal.length * GROWTH);
  const longer = pieces.map((piece, index) => {
    if (index % 2 === 1) return `{${piece}}`;
    let text = '';
    for (const letter of piece) {
      text += letter;
      if (missing > 0 && VOWEL.test(letter)) {
        text += letter.toLowerCase();
        missing--;
      }
    }
    return text;
  });
  return `⟦${longer.join('')}${'·'.repeat(missing)}⟧`;
}

export function stretched<C>(catalog: C): C {
  const stretch = (node: Message | Catalog): Message | Catalog => {
    if (typeof node === 'string') return marked(node);
    if (isForms(node)) return Object.fromEntries(Object.entries(node).map(([form, text]) => [form, marked(text)])) as Message;
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, stretch(child)]));
  };
  return stretch(catalog as Catalog) as C;
}
