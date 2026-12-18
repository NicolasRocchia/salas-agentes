import { useLayoutEffect, useRef, useState } from 'react';
import { Markdown } from './Markdown.tsx';
import type { Mentionable } from './mentions.ts';

const FOLD_OVER = 420;

interface MessageBodyProps {
  text: string;
  people: Mentionable;
  foldable: boolean;
  open: boolean | undefined;
  onOpen: (open: boolean) => void;
}

export function MessageBody({ text, people, foldable, open, onOpen }: MessageBodyProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!foldable || !body) return;
    const measure = () => setTall(body.scrollHeight > FOLD_OVER);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [foldable, text]);

  const canFold = foldable && tall;
  const folded = canFold && !open;
  const toggle = () => {
    onOpen(folded);
    if (!folded) requestAnimationFrame(() => bodyRef.current?.closest('.message')?.scrollIntoView({ block: 'nearest' }));
  };

  return (
    <>
      <div
        ref={bodyRef}
        className={folded ? 'message-body folded' : 'message-body'}
        onFocus={folded ? (event) => event.target.matches(':focus-visible') && onOpen(true) : undefined}
      >
        <Markdown text={text} people={people} />
      </div>
      {canFold && (
        <button type="button" className="small fold-toggle" onClick={toggle}>
          {folded ? 'Ver todo' : 'Ver menos'}
        </button>
      )}
    </>
  );
}
