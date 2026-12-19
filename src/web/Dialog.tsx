import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { focusFirst, ROOM_START } from './focus.ts';

interface DialogProps {
  titleId: string;
  describedBy?: string;
  wide?: boolean;
  medium?: boolean;
  reader?: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function Dialog({ titleId, describedBy, wide, medium, reader, onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [opener] = useState(() => document.activeElement);

  // showModal enfoca el primer control: lo que marca data-initial-focus se enfoca después.
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
      // El botón que la abrió pudo desaparecer, o quedar en un lateral que se ocultó. Con el panel encima, la charla está inerte.
      if (document.activeElement === document.body) focusFirst([ROOM_START, '#room-panel [aria-selected="true"]']);
    };
  }, []);

  // React hace subir el close de un diálogo hasta el que lo contiene, aunque en el DOM no suba.
  const closeOwn = (event: SyntheticEvent) => {
    if (event.target === event.currentTarget) onClose();
  };

  return (
    <dialog ref={ref} className={`dialog${wide ? ' wide' : medium ? ' medium' : reader ? ' reader' : ''}`} aria-labelledby={titleId} aria-describedby={describedBy} onClose={closeOwn}>
      {children}
    </dialog>
  );
}
