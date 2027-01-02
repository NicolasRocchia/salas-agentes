import { useEffect, useState, type RefObject } from 'react';

const MARGIN = '-24px 0px';
const NONE: ReadonlySet<string> = new Set();

// Lo que espera a la persona y se está viendo en la charla. null hasta saberlo.
export function useShownTurns(scrollRef: RefObject<HTMLElement | null>, version: string): ReadonlySet<string> | null {
  const [shown, setShown] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const waiting = [...(scrollRef.current?.querySelectorAll<HTMLElement>('[data-turn]') ?? [])];
    if (waiting.length === 0 || typeof IntersectionObserver === 'undefined') return setShown(NONE);
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const key = (target as HTMLElement).dataset.turn!;
          if (isIntersecting) visible.add(key);
          else visible.delete(key);
        }
        setShown(new Set(visible));
      },
      { root: scrollRef.current, rootMargin: MARGIN },
    );
    for (const each of waiting) observer.observe(each);
    return () => observer.disconnect();
  }, [version]);
  return shown;
}
