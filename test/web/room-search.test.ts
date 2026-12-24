import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useRef, useState } from 'react';
import type { RoomEvent } from '../../src/shared/types.ts';
import { following, mount, readable, settled, typeInto, web } from './mount.ts';

const { RoomSearch } = await web<typeof import('../../src/web/RoomSearch.tsx')>('RoomSearch.tsx');
type Found = import('../../src/web/RoomSearch.tsx').Found;

const nobody = new Map();
const messages = (bodies: string[]) => bodies.map((body, index) => ({ seq: index + 1, type: 'message', body }) as RoomEvent);

function shown(t: TestContext, events: RoomEvent[]) {
  const scroller = document.body.appendChild(document.createElement('div'));
  t.after(() => scroller.remove());
  for (const { seq, body } of events) {
    const message = scroller.appendChild(document.createElement('div'));
    message.dataset.seq = `${seq}`;
    const text = message.appendChild(document.createElement('div'));
    text.className = 'message-body';
    text.appendChild(document.createElement('p')).textContent = body;
  }
  return scroller;
}

function Search({ scroller, events, onClose }: { scroller: HTMLDivElement; events: RoomEvent[]; onClose: () => void }) {
  const [found, setFound] = useState<Found | null>(null);
  const scrollRef = useRef(scroller);
  const inputRef = useRef<HTMLInputElement>(null);
  return createElement(RoomSearch, { scrollRef, inputRef, events, people: nobody, found, onFound: setFound, onClose });
}

const key = (target: Element, name: string) =>
  act(() => target.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }) as unknown as Event));

test('el buscador de la sala cambia con el idioma sin perder lo escrito ni el resultado', async (t) => {
  const speak = following(t);
  const events = messages(['Vamos con SQLite', 'SQLite alcanza', 'Queda así']);
  const scroller = shown(t, events);
  let closed = 0;
  const { container } = await mount(t, createElement(Search, { scroller, events, onClose: () => void closed++ }));
  const field = container.querySelector('input')!;
  const count = () => container.querySelector('[role="status"]')!.textContent;

  assert.deepEqual(readable(container), [
    'Buscar en los mensajes de esta sala', 'Buscar en los mensajes de esta sala',
    'Resultado anterior', 'Anterior (Enter)', '↑',
    'Resultado siguiente', 'Siguiente (Mayús+Enter)', '↓',
    'Cerrar la búsqueda', 'Cerrar (Esc)', '✕',
  ]);
  assert.equal(document.activeElement, field);

  await typeInto(field, 'sqlite');
  await settled();
  assert.equal(count(), '2 de 2');
  await key(field, 'Enter');
  assert.equal(count(), '1 de 2');

  await speak('en');
  assert.deepEqual(readable(container), [
    "Search this room's messages", "Search this room's messages",
    '1 of 2',
    'Previous result', 'Previous (Enter)', '↑',
    'Next result', 'Next (Shift+Enter)', '↓',
    'Close search', 'Close (Esc)', '✕',
  ]);
  assert.equal(container.querySelector('input'), field);
  assert.equal(document.activeElement, field);
  assert.equal(field.value, 'sqlite');

  await typeInto(field, 'postgres');
  await settled();
  assert.equal(count(), 'No matches in this room.');
  await speak('es');
  assert.equal(count(), 'No aparece en esta sala.');

  await key(field, 'Escape');
  assert.equal(closed, 1);
});
