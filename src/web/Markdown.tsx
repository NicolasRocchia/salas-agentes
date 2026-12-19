import { isValidElement, memo, useMemo, type ReactNode } from 'react';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CopyButton } from './CopyButton.tsx';
import { colorMentions, type Mentionable } from './mentions.ts';

const plugins = [remarkGfm];

function textOf(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return typeof node === 'string' ? node : '';
}

const components: Components = {
  a: ({ href, children }) =>
    href && /^https?:\/\//i.test(href)
      ? <a href={href} title={href} target="_blank" rel="noopener noreferrer">{children}</a>
      : <>{children}</>,
  // Cargar una imagen remota avisa a su servidor: un texto malicioso podría usarla para sacar datos de la sala.
  img: ({ src, alt }) => <span className="muted">[imagen: {[alt, src].filter(Boolean).join(' · ')}]</span>,
  pre: ({ children }) => (
    <div className="code-block">
      <pre tabIndex={0}>{children}</pre>
      <CopyButton small text={textOf(children).replace(/\n$/, '')} label="Copiar" title="Copiar el código" />
    </div>
  ),
  table: ({ children }) => <div className="table-scroll" tabIndex={0}><table>{children}</table></div>,
};

const rehypeOptions: Options['remarkRehypeOptions'] = {
  footnoteLabel: 'Notas al pie',
  handlers: {
    // Una nota se dibuja solo donde se la llama. En el documento la llamada puede estar en otra sección, y el texto no se vería.
    footnoteDefinition: (state, note) => {
      if (state.footnoteOrder.includes(note.identifier.toUpperCase())) return undefined;
      const content = state.all(note);
      const [first] = content;
      const target = first?.type === 'element' && first.tagName === 'p' ? first.children : content;
      target.unshift({ type: 'text', value: `[^${note.label}]: ` });
      return content;
    },
  },
};

const NOBODY: Mentionable = new Map();

export const Markdown = memo(function Markdown({ text, people = NOBODY }: { text: string; people?: Mentionable }) {
  const rehypePlugins = useMemo(() => [() => colorMentions(people)], [people]);
  return (
    <ReactMarkdown remarkPlugins={plugins} remarkRehypeOptions={rehypeOptions} rehypePlugins={rehypePlugins} components={components}>
      {text}
    </ReactMarkdown>
  );
});
