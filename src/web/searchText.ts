import { append, fold, matchesIn } from './search.ts';

interface Part {
  node: Text;
  start: number;
  at: number[] | null;
}

export interface MessageText {
  text: string;
  parts: Part[];
}

const BLOCKS = 'p, li, pre, td, th, h1, h2, h3, h4, h5, h6, blockquote, .message-author';

export function readMessage(message: Element): MessageText {
  const parts: Part[] = [];
  let text = '';
  let block: Element | null = null;
  for (const root of message.querySelectorAll('.message-author > span:first-child, .message-body, .message-ask')) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const parent = node.parentElement!;
      if (parent.closest('button, .ask-state')) continue;
      const own = parent.closest(BLOCKS);
      // Dos párrafos seguidos no forman una palabra.
      if (text && own !== block) text += '\n';
      block = own;
      const folded = fold(node.data);
      const joined = append(text, folded.text);
      parts.push({ node, start: joined.start, at: folded.at });
      text = joined.text;
    }
  }
  return { text, parts };
}

function place(parts: Part[], offset: number, end: boolean): [Text, number] {
  const part = parts.findLast(({ start }) => (end ? start < offset : start <= offset))!;
  const inside = offset - part.start;
  return [part.node, part.at ? part.at[inside]! : inside];
}

export function rangesOf({ text, parts }: MessageText, query: string, limit: number): StaticRange[] {
  return matchesIn(text, query, limit).map((start) => {
    const [startContainer, startOffset] = place(parts, start, false);
    const [endContainer, endOffset] = place(parts, start + query.length, true);
    return new StaticRange({ startContainer, startOffset, endContainer, endOffset });
  });
}
