import { useEffect, useRef, type ReactNode } from 'react';

interface DialogProps {
  titleId: string;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function Dialog({ titleId, wide, onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => ref.current?.showModal(), []);

  return (
    <dialog ref={ref} className={wide ? 'dialog wide' : 'dialog'} aria-labelledby={titleId} onClose={onClose}>
      {children}
    </dialog>
  );
}
