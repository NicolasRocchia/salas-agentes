import { useId, type ReactNode, type Ref } from 'react';
import { Glyph } from './Glyph.tsx';

interface TurnCardProps {
  ref?: Ref<HTMLElement>;
  // Lo que identifica en la charla a lo que espera: dice si está a la vista.
  turn?: string;
  title: ReactNode;
  about?: ReactNode;
  children: ReactNode;
}

export function TurnCard({ ref, turn, title, about, children }: TurnCardProps) {
  const titleId = useId();
  return (
    <section ref={ref} className="turn-card" data-turn={turn} aria-labelledby={titleId} tabIndex={-1}>
      <div className="turn-card-head">
        <Glyph kind="turn" />
        <h2 id={titleId}>{title}</h2>
        {about}
      </div>
      {children}
    </section>
  );
}
