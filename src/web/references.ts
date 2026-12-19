import type { FootnoteDefinition, Nodes, Root, RootContent } from 'mdast';

const childrenOf = (node: Nodes): RootContent[] => ('children' in node ? node.children : []);
const nodesIn = (node: Nodes): Nodes[] => [node, ...childrenOf(node).flatMap(nodesIn)];

// Markdown no dibuja una nota al pie que nadie llama. En una sección, la llamada puede estar en otra, y su texto no se vería.
export const showEveryNote = () => (tree: Root) => {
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
