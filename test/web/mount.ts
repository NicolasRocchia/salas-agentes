import { pageErrors } from './dom.ts';
import assert from 'node:assert/strict';
import { after, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createServer, mergeConfig } from 'vite';
import type { Language } from '../../src/shared/texts/index.ts';
import config from '../../vite.config.ts';

const vite = await createServer(
  mergeConfig(config, { server: { middlewareMode: true, ws: false, hmr: false }, appType: 'custom', logLevel: 'error' }),
);
after(() => vite.close());

export const web = <T>(file: string) => vite.ssrLoadModule(`/${file}`) as Promise<T>;

// Lo compartido se carga por el mismo camino que la pantalla: importado directo sería otra copia, con su propio idioma.
export const shared = <T>(file: string) =>
  vite.ssrLoadModule(`/@fs/${fileURLToPath(new URL(`../../src/shared/${file}`, import.meta.url)).replaceAll('\\', '/')}`) as Promise<T>;

const { setLanguage } = await shared<typeof import('../../src/shared/texts/index.ts')>('texts/index.ts');

// Devuelve cómo cambiar de idioma, y al terminar la prueba deja el español.
export function following(t: TestContext) {
  t.after(() => act(() => setLanguage('es')));
  return (language: Language) => act(() => setLanguage(language));
}

// El árbol saldría igual aunque algo se hubiera vuelto a montar, o aunque un control mostrara otra cosa que su atributo:
// por eso lo que devuelve kept se compara como objeto, con lo que cada uno tiene elegido, y el foco tiene que seguir donde estaba.
export const inBoth = <Said>(es: Said, en: Said) =>
  async function said<T>(speak: ReturnType<typeof following>, read: () => T, expected: (P: Said) => T, kept: () => unknown[]) {
    const live = () => {
      const parts = kept();
      const chosen = parts.map((each) => {
        const { value, checked, selected, disabled } = (each ?? {}) as Partial<HTMLInputElement & HTMLOptionElement>;
        return [value, checked, selected, disabled];
      });
      return { parts, chosen, focused: document.activeElement };
    };
    const before = live();
    const same = (lost: string) => {
      const now = live();
      assert.ok(now.parts.length === before.parts.length && now.parts.every((each, index) => each === before.parts[index]), lost);
      assert.deepEqual(now.chosen, before.chosen, lost);
      assert.equal(now.focused, before.focused, lost);
    };
    assert.deepEqual(read(), expected(es));
    await speak('en');
    assert.deepEqual(read(), expected(en));
    same('al pasar al inglés se perdió algo');
    await speak('es');
    assert.deepEqual(read(), expected(es));
    same('al volver al español se perdió algo');
  };

export async function mount(t: TestContext, node: ReactNode) {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const unmount = () => act(() => root.unmount());
  // Antes de dibujar: si el primer dibujo falla, el contenedor no le queda a la prueba siguiente.
  t.after(async () => {
    try {
      await unmount();
    } finally {
      container.remove();
    }
    // Sin esto, la prueba pasaría aunque la pantalla hubiera fallado por dentro.
    assert.equal(pageErrors(), '');
  });
  await act(() => root.render(node));
  return { container, unmount };
}

// Con el reloj de verdad aunque la prueba simule setTimeout: si no, esta espera no terminaría nunca.
const realTimeout = setTimeout;

export const settled = () => act(() => new Promise<void>((resolve) => realTimeout(resolve)));

// Lo que pasa cuando la persona vuelve a la ventana de Salas.
export async function comeBack() {
  await act(() => void window.dispatchEvent(new window.Event('focus')));
  await settled();
}

// Con el setter original y no con field.value: React anota lo que se pone por ahí y no vería el cambio.
export const typeInto = (field: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, text);
    field.dispatchEvent(new window.Event('input', { bubbles: true }));
  });

const ORDER = ['id', 'type', 'role', 'tabindex', 'title', 'aria-label', 'aria-labelledby', 'aria-describedby', 'aria-live', 'open', 'data-initial-focus'];

// Los nodos de texto seguidos cuentan como uno: en cuántos se parte una frase no se ve ni se lee.
export function outline(node: Element): string[] {
  const names = node.getAttributeNames().filter((name) => name !== 'class');
  const marks = [...ORDER.filter((name) => names.includes(name)), ...names.filter((name) => !ORDER.includes(name))].map((name) => `[${name}="${node.getAttribute(name)}"]`);
  const head = [node.tagName.toLowerCase(), ...node.className.split(' ').filter(Boolean).map((name) => `.${name}`), ...marks].join('');
  const below: (string | Element)[] = [];
  for (const child of node.childNodes) {
    if (child.nodeType === window.Node.ELEMENT_NODE) below.push(child as unknown as Element);
    else if (typeof below.at(-1) === 'string') below[below.length - 1] += child.textContent!;
    else below.push(child.textContent!);
  }
  if (below.length === 1 && typeof below[0] === 'string') return [`${head} "${below[0]}"`];
  return [head, ...below.flatMap((part) => (typeof part === 'string' ? [`"${part}"`] : outline(part))).map((line) => `  ${line}`)];
}

// Lo que no se pudo leer, con su motivo y el botón para volver a intentarlo.
export const notLoaded = (said: string, retry: string): string[] => ['div.failed[role="alert"]', `  p.error "${said}"`, `  button.secondary[type="button"] "${retry}"`];

const SPOKEN = ['aria-label', 'aria-description', 'title', 'alt', 'placeholder'];

export function readable(root: Element): string[] {
  const own = SPOKEN.flatMap((name) => root.getAttribute(name) || []);
  // React copia al contenido del campo lo que escribió la persona: eso no lo dice la app.
  if (root.tagName === 'TEXTAREA') return own;
  const below = [...root.childNodes].flatMap((node) => {
    if (node.nodeType === window.Node.ELEMENT_NODE) return readable(node as Element);
    const text = node.nodeType === window.Node.TEXT_NODE ? node.textContent!.trim() : '';
    return text ? [text] : [];
  });
  return [...own, ...below];
}
