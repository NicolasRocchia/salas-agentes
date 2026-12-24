import { after } from 'node:test';
import { Window } from 'happy-dom';

// No registrar la biblioteca entera como global: cambia los relojes de Node, y Vite, que carga los componentes, deja de andar.
const window = new Window({ url: 'http://127.0.0.1/' });

// happy-dom todavía no trae StaticRange, con el que la búsqueda anota dónde está cada resultado.
class StaticRange {
  constructor(ends: object) {
    Object.assign(this, ends);
  }
}

const globals = {
  window,
  document: window.document,
  navigator: window.navigator,
  location: window.location,
  localStorage: window.localStorage,
  HTMLElement: window.HTMLElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  MutationObserver: window.MutationObserver,
  ResizeObserver: window.ResizeObserver,
  NodeFilter: window.NodeFilter,
  CSS: window.CSS,
  StaticRange,
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
// happy-dom todavía no trae el popover, que la pantalla cierra al elegir una opción de un menú.
if (!('hidePopover' in window.HTMLElement.prototype)) Object.assign(window.HTMLElement.prototype, { hidePopover() {} });
after(() => window.happyDOM.close());

// La biblioteca se guarda acá lo que falla dentro de un aviso suyo, como el de un observador. Leerlo lo vacía.
export const pageErrors = () => window.happyDOM.virtualConsolePrinter.readAsString();
