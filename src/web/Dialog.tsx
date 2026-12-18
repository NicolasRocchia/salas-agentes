import { useEffect, useRef, type ReactNode } from 'react';

interface DialogProps {
  titleId: string;
  describedBy?: string;
  wide?: boolean;
  medium?: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function Dialog({ titleId, describedBy, wide, medium, onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  // showModal enfoca el primer control: lo que marca data-initial-focus se enfoca después.
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
  }, []);

  return (
    <dialog ref={ref} className={wide ? 'dialog wide' : medium ? 'dialog medium' : 'dialog'} aria-labelledby={titleId} aria-describedby={describedBy} onClose={onClose}>
      {children}
    </dialog>
  );
}
