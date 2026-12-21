import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { isOverlayOpen, onUncover } from './overlays.ts';

// La línea de novedades sigue en su lugar después de leerla: el botón que lleva hasta ella se ofrece hasta que se ve, una vez por visita.
export function useNewAbove(scrollRef: RefObject<HTMLElement | null>, newFrom: number | null, covered: boolean) {
  const lineRef = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<number | null>(null);
  const [above, setAbove] = useState(false);
  const pending = newFrom !== null && newFrom !== seen;

  useLayoutEffect(() => {
    if (!pending) return;
    const scroller = scrollRef.current!;
    const look = () => {
      const frame = scroller.getBoundingClientRect();
      const line = lineRef.current!.getBoundingClientRect();
      setAbove(line.bottom <= frame.top);
      if (!covered && !isOverlayOpen() && line.bottom > frame.top && line.top < frame.bottom) setSeen(newFrom);
    };
    look();
    const observer = new ResizeObserver(look);
    for (const box of [scroller, scroller.firstElementChild!]) observer.observe(box);
    scroller.addEventListener('scroll', look);
    const stopLooking = onUncover(look);
    return () => {
      stopLooking();
      observer.disconnect();
      scroller.removeEventListener('scroll', look);
    };
  }, [newFrom, pending, covered]);

  return { lineRef, newAbove: pending && above };
}
