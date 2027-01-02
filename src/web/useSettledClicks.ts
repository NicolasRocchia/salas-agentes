import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';
import { onUncover } from './overlays.ts';

// Lo que Windows deja pasar, de fábrica, entre los dos clics de un doble clic.
const SETTLE_MS = 500;

// React copia en el contenido del campo lo que la persona escribe: cambia el texto y no corre ningún botón.
const isTyping = ({ target }: MutationRecord) => target instanceof HTMLTextAreaElement;

// Lo que aparece, cambia o se va corre los botones, y un pedido nuevo reemplaza al anterior: un clic que ya iba en
// camino podría aceptar un comando que nadie leyó.
export function useSettling(listRef: RefObject<HTMLElement | null>, version = ''): () => boolean {
  const changedAtRef = useRef(0);
  const pressedAtRef = useRef(Infinity);
  const changedBehindRef = useRef(false);
  const unsettle = () => {
    changedAtRef.current = performance.now();
    changedBehindRef.current = [...document.querySelectorAll('dialog[open]')].some((dialog) => !dialog.contains(listRef.current));
  };
  useLayoutEffect(unsettle, [version]);
  useLayoutEffect(() => {
    const list = listRef.current!;
    const observer = new MutationObserver((records) => records.every(isTyping) || unsettle());
    observer.observe(list, { childList: true, characterData: true, subtree: true });
    const listening = new AbortController();
    const { signal } = listening;
    const press = () => {
      pressedAtRef.current = performance.now();
    };
    // Lo que cambió con la ventana minimizada recién se ve al volver.
    document.addEventListener('visibilitychange', unsettle, { signal });
    // Y lo que cambió detrás de un diálogo, al cerrarlo.
    const stopLooking = onUncover(() => changedBehindRef.current && unsettle());
    list.addEventListener('pointerdown', press, { signal });
    // Con Espacio, el clic recién sale al soltar la tecla. Con Enter sale enseguida, pero lo frenaría la marca de un clic que se arrastró afuera.
    list.addEventListener('keydown', ({ key, repeat }) => (key === ' ' || key === 'Enter') && !repeat && press(), { signal });
    return () => {
      stopLooking();
      observer.disconnect();
      listening.abort();
    };
  }, []);
  return () => {
    const pressedAt = pressedAtRef.current;
    pressedAtRef.current = Infinity;
    return pressedAt >= changedAtRef.current && performance.now() - changedAtRef.current >= SETTLE_MS;
  };
}

export function useSettledClicks(listRef: RefObject<HTMLElement | null>, version?: string) {
  const isSettled = useSettling(listRef, version);
  return (event: MouseEvent) => {
    if (isSettled()) return;
    event.stopPropagation();
    event.preventDefault();
  };
}
