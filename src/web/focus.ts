export const ROOM_START = '.no-agents .primary, .composer textarea';

// Uno escondido, inerte o que ya no está no recibe el foco: se prueba con el que sigue.
export function focusFirst(targets: (string | Element | null)[]) {
  for (const target of targets) {
    const element = typeof target === 'string' ? document.querySelector(target) : target;
    if (!(element instanceof HTMLElement)) continue;
    element.focus();
    if (document.activeElement === element) return;
  }
}
