export const isOverlayOpen = (): boolean => document.querySelector('dialog[open], :popover-open') !== null;

// Al cerrarse un diálogo el foco vuelve a la página: es el momento de mirar de nuevo. Una lista puede cerrarse sin moverlo.
export function onUncover(look: () => void): () => void {
  document.addEventListener('focusin', look);
  document.addEventListener('toggle', look, true);
  return () => {
    document.removeEventListener('focusin', look);
    document.removeEventListener('toggle', look, true);
  };
}
