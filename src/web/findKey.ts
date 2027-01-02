import { isKey, SEARCH_KEY } from './shortcuts.ts';

export const isFindKey = (event: KeyboardEvent) =>
  event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && isKey(event, SEARCH_KEY) && !document.querySelector('dialog[open]');

// Con la revisión a la vista, Ctrl+F busca entre sus archivos, salvo que el foco esté en la charla.
export const findsFiles = () => document.querySelector('.file-search')?.checkVisibility() === true && !document.activeElement?.closest('.main');
