import { after } from 'node:test';
import { Window } from 'happy-dom';

// No registrar la biblioteca entera como global: cambia los relojes de Node, y Vite, que carga los componentes, deja de andar.
const window = new Window({ url: 'http://127.0.0.1/' });
const globals = { window, document: window.document, navigator: window.navigator, localStorage: window.localStorage, IS_REACT_ACT_ENVIRONMENT: true };
for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
after(() => window.happyDOM.close());
