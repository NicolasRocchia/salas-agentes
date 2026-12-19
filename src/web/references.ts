import type { FootnoteDefinition, Nodes, Root, RootContent } from 'mdast';
import type { Options } from 'react-markdown';

export type TextPlugin = Extract<NonNullable<Options['remarkPlugins']>[number], (...settings: never[]) => unknown>;

const childrenOf = (node: Nodes): RootContent[] => ('children' in node ? node.children : []);
const nodesIn = (node: Nodes): Nodes[] => [node, ...childrenOf(node).flatMap(nodesIn)];
const folded = (text: string) => text.replace(/[\s>]+/g, ' ').toLowerCase().toUpperCase();
const escaped = (url: string) => url.replace(/[&<>\\\r\n]/g, (char) => `&#${char.charCodeAt(0)};`);

// Una sección se dibuja sola, y Markdown deja como texto un enlace si su destino está definido en otra.
export function linksOf(document: string): TextPlugin {
  let links: { name: string; definition: string }[] | undefined;
  return function () {
    return (tree, file) => {
      links ??= nodesIn(this.parse(document) as Root)
        .filter((node) => node.type === 'definition')
        .map(({ identifier, url }) => ({ name: folded(identifier), definition: `[${identifier}]: <${escaped(url)}>` }));
      const text = folded(String(file));
      // Solo los que nombra: con todos, un documento con cientos de enlaces tarda varios segundos en abrir.
      const named = links.filter(({ name }) => text.includes(name));
      return named.length === 0 ? tree : this.parse(`${named.map(({ definition }) => definition).join('\n')}\n\n${file}`);
    };
  };
}

// Markdown no dibuja una nota al pie que nadie llama. En una sección, la llamada puede estar en otra, y su texto no se vería.
export const showEveryNote: TextPlugin = () => (tree: Root) => {
  const notes = new Map<string, FootnoteDefinition>();
  for (const node of nodesIn(tree)) {
    if (node.type === 'footnoteDefinition' && !notes.has(node.identifier)) notes.set(node.identifier, node);
  }
  const called = new Set<Nodes | undefined>();
  const follow = (node: Nodes) => {
    if (node.type === 'footnoteDefinition') return;
    const note = node.type === 'footnoteReference' ? notes.get(node.identifier) : undefined;
    if (note && !called.has(note)) {
      called.add(note);
      note.children.forEach(follow);
    }
    childrenOf(node).forEach(follow);
  };
  follow(tree);

  const place = (node: RootContent): RootContent[] => {
    if ('children' in node) node.children = node.children.flatMap(place) as never;
    if (node.type === 'footnoteReference' && !called.has(notes.get(node.identifier))) return [{ type: 'text', value: `[^${node.label}]` }];
    if (node.type !== 'footnoteDefinition' || called.has(node)) return [node];
    const mark = { type: 'text' as const, value: `[^${node.label}]: ` };
    const [first] = node.children;
    if (first?.type === 'paragraph') first.children.unshift(mark);
    else node.children.unshift({ type: 'paragraph', children: [mark] });
    return node.children;
  };
  tree.children = tree.children.flatMap(place);
};
