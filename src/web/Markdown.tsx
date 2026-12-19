import { isValidElement, memo, useMemo, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CopyButton } from './CopyButton.tsx';
import { colorMentions, type Mentionable } from './mentions.ts';
import { showEveryNote, type TextPlugin } from './references.ts';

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

const rehypeOptions = { footnoteLabel: 'Notas al pie' };

const NOBODY: Mentionable = new Map();

interface MarkdownProps {
  text: string;
  people?: Mentionable;
  links?: TextPlugin;
}

export const Markdown = memo(function Markdown({ text, people = NOBODY, links }: MarkdownProps) {
  const remarkPlugins = useMemo(() => [remarkGfm, ...(links ? [links] : []), showEveryNote], [links]);
  const rehypePlugins = useMemo(() => [() => colorMentions(people)], [people]);
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} remarkRehypeOptions={rehypeOptions} rehypePlugins={rehypePlugins} components={components}>
      {text}
    </ReactMarkdown>
  );
});
