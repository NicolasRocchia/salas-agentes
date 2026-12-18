import { useEffect, useRef, type ReactNode } from 'react';

interface DialogProps {
  titleId: string;
  wide?: boolean;
  medium?: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function Dialog({ titleId, wide, medium, onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => ref.current?.showModal(), []);

  return (
    <dialog ref={ref} className={wide ? 'dialog wide' : medium ? 'dialog medium' : 'dialog'} aria-labelledby={titleId} onClose={onClose}>
      {children}
    </dialog>
  );
}
