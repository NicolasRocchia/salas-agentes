import { useState, type ReactNode } from 'react';

interface FoldProps {
  id: string;
  title: string;
  summary: string;
  children: ReactNode;
}

export function Fold({ id, title, summary, children }: FoldProps) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rules">
      <h2>
        <button className="fold-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <span>{title}</span>
          <span className="muted fold-summary">{summary}</span>
          <span className="muted" aria-hidden="true">{open ? '▾' : '▸'}</span>
        </button>
      </h2>
      {open && <div id={id} className="fold-body">{children}</div>}
    </section>
  );
}
