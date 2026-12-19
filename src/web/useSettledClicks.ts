import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';

// Lo que Windows deja pasar, de fábrica, entre los dos clics de un doble clic.
const SETTLE_MS = 500;

// Lo que aparece, cambia o se va corre los botones, y un pedido nuevo reemplaza al anterior: un clic que ya iba en
// camino podría aceptar un comando que nadie leyó.
export function useSettledClicks(listRef: RefObject<HTMLElement | null>, version = '') {
  const changedAtRef = useRef(0);
  const unsettle = () => {
    changedAtRef.current = performance.now();
  };
  useLayoutEffect(unsettle, [version]);
  useLayoutEffect(() => {
    const observer = new MutationObserver(unsettle);
    observer.observe(listRef.current!, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return (event: MouseEvent) => {
    if (performance.now() - changedAtRef.current < SETTLE_MS) event.stopPropagation();
  };
}
