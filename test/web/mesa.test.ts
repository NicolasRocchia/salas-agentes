import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement } from 'react';
import type { Room } from '../../src/shared/types.ts';
import { following, mount, readable, settled, typeInto, web } from './mount.ts';

const { MetasalaBox } = await web<typeof import('../../src/web/MetasalaBox.tsx')>('MetasalaBox.tsx');
const { RaiseActions } = await web<typeof import('../../src/web/RaiseActions.tsx')>('RaiseActions.tsx');

interface Sent {
  call: string;
  body: { body?: string; request?: number; clientId?: string };
}

function network(t: TestContext) {
  const sent: Sent[] = [];
  let refused: object | null = null;
  t.mock.method(globalThis, 'fetch', async (url: string, { method, body }: { method: string; body: string }) => {
    sent.push({ call: `${method} ${url}`, body: JSON.parse(body) });
    return refused ? Response.json(refused, { status: 409 }) : Response.json({}, { status: 201 });
  });
  return { sent, refuse: (problem: object | null) => void (refused = problem) };
}

const press = async (button: Element) => {
  await act(async () => (button as HTMLElement).click());
  await settled();
};
const errorOf = (container: Element) => container.querySelector('.error')?.textContent ?? null;

test('los botones de una propuesta para la mesa cambian con el idioma, también a medio editar', async (t) => {
  t.after(() => localStorage.clear());
  const speak = following(t);
  const { sent, refuse } = network(t);
  const { container } = await mount(t, createElement(RaiseActions, { roomId: 'plan', seq: 7, name: 'Ana', text: 'SQLite' }));
  const says = () => readable(container);
  const button = (label: string) => container.querySelector(`button[aria-label="${label}"]`)!;

  assert.deepEqual(says(), [
    'Enviar a la mesa la propuesta de Ana', 'Enviar', 'Editar la propuesta de Ana antes de enviarla', 'Editar', 'Descartar la propuesta de Ana', 'Descartar',
  ]);
  await speak('en');
  assert.deepEqual(says(), [
    "Send Ana's proposal to the table", 'Send', "Edit Ana's proposal before sending it", 'Edit', "Discard Ana's proposal", 'Discard',
  ]);

  await press(button("Edit Ana's proposal before sending it"));
  const editor = container.querySelector('textarea')!;
  assert.equal(document.activeElement, editor);
  await typeInto(editor, 'SQLite con WAL');
  assert.deepEqual(says(), [
    "Text of Ana's proposal", "Send Ana's proposal to the table, with your changes", 'Send', "Cancel changes to Ana's proposal", 'Cancel', "Discard Ana's proposal", 'Discard',
  ]);

  await speak('es');
  assert.equal(container.querySelector('textarea'), editor);
  assert.equal(document.activeElement, editor);
  assert.equal(editor.value, 'SQLite con WAL');
  assert.deepEqual(says(), [
    'Texto de la propuesta de Ana', 'Enviar a la mesa la propuesta de Ana, con tus cambios', 'Enviar', 'Cancelar los cambios a la propuesta de Ana', 'Cancelar', 'Descartar la propuesta de Ana', 'Descartar',
  ]);

  refuse({ message: 'Esa propuesta ya no está pendiente: se mandó o se descartó.', code: 'raise_not_open' });
  await press(button('Enviar a la mesa la propuesta de Ana, con tus cambios'));
  assert.deepEqual(sent.map(({ call, body }) => [call, body.request, body.body]), [['POST /api/rooms/plan/raises', 7, 'SQLite con WAL']]);
  assert.equal(errorOf(container), 'Esa propuesta ya no está pendiente: se mandó o se descartó.');
  await speak('en');
  assert.equal(errorOf(container), 'That proposal is no longer pending: it was sent or discarded.');

  await press(button("Cancel changes to Ana's proposal"));
  assert.equal(container.querySelector('textarea'), null);
  refuse(null);
  await press(button("Send Ana's proposal to the table"));
  assert.deepEqual(sent[1], { call: 'POST /api/rooms/plan/raises', body: { request: 7, clientId: sent[1]!.body.clientId } });
  assert.notEqual(sent[1]!.body.clientId, sent[0]!.body.clientId);
  assert.equal(errorOf(container), null);

  await press(button("Discard Ana's proposal"));
  assert.equal(sent[2]!.call, 'DELETE /api/rooms/plan/raises/7');
});

test('el campo de la mesa cambia con el idioma y conserva lo escrito', async (t) => {
  t.after(() => localStorage.clear());
  const speak = following(t);
  const { sent, refuse } = network(t);
  let scrolled = 0;
  const room = { id: 'plan', linkedSince: 4 } as Room;
  const { container } = await mount(t, createElement(MetasalaBox, { room, onSend: () => void scrolled++ }));
  const field = container.querySelector('textarea')!;
  const send = container.querySelector('button[type="submit"]') as HTMLButtonElement;

  assert.deepEqual(readable(container), [
    'Tu mensaje para la mesa',
    'Escribí a la mesa…',
    'Lo leen las otras salas. Sale con el nombre de tu sala y no les da la palabra a tus agentes.',
    'Enter envía. Shift+Enter agrega una línea.',
    'Enviar a la mesa',
  ]);
  assert.equal(document.activeElement, field);
  assert.equal(send.disabled, true);

  await typeInto(field, 'Vamos con SQLite');
  await speak('en');
  assert.deepEqual(readable(container), [
    'Your message to the table',
    'Write to the table…',
    "The other rooms read it. It goes out under your room's name and doesn't give your agents the floor.",
    'Enter sends. Shift+Enter adds a line.',
    'Send to the table',
  ]);
  assert.equal(container.querySelector('textarea'), field);
  assert.equal(document.activeElement, field);
  assert.equal(field.value, 'Vamos con SQLite');

  refuse({ message: 'Esta sala no pertenece a una mesa.', code: 'not_in_metasala' });
  await press(send);
  assert.equal(errorOf(container), "This room isn't joined to a table. Your text is still here.");
  assert.equal(field.value, 'Vamos con SQLite');
  await speak('es');
  assert.equal(errorOf(container), 'Esta sala no pertenece a una mesa. Tu texto sigue acá.');

  refuse(null);
  await press(send);
  assert.deepEqual(sent.map(({ call, body }) => [call, body.body]), [
    ['POST /api/rooms/plan/raises', 'Vamos con SQLite'],
    ['POST /api/rooms/plan/raises', 'Vamos con SQLite'],
  ]);
  assert.equal(sent[1]!.body.clientId, sent[0]!.body.clientId);
  assert.equal(field.value, '');
  assert.equal(errorOf(container), null);
  assert.equal(scrolled, 1);
});

test('volver a la mesa con un envío sin respuesta no lo repite', async (t) => {
  t.after(() => localStorage.clear());
  const ids: string[] = [];
  const answers: (() => void)[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, { body }: { body: string }) => {
    ids.push(JSON.parse(body).clientId);
    return new Promise<Response>((resolve) => answers.push(() => resolve(Response.json({}, { status: 201 }))));
  });
  const room = { id: 'plan', linkedSince: 4 } as Room;
  const open = async () => {
    const { container, unmount } = await mount(t, createElement(MetasalaBox, { room, onSend() {} }));
    return { field: container.querySelector('textarea')!, send: container.querySelector('button[type="submit"]')!, leave: unmount };
  };

  const text = 'Vamos con SQLite';
  let box = await open();
  const reopen = async () => {
    await box.leave();
    box = await open();
  };
  const reply = async (index: number) => {
    answers[index]!();
    await settled();
  };

  await typeInto(box.field, text);
  await press(box.send);
  await reopen();
  assert.equal(box.field.value, text);
  await reply(0);
  assert.equal(box.field.value, '', 'la respuesta vacía el campo aunque se haya vuelto a montar');

  await typeInto(box.field, text);
  await press(box.send);
  await reopen();
  await press(box.send);
  assert.equal(ids[2], ids[1]);
  await reply(2);
  await typeInto(box.field, text);
  await reply(1);
  assert.equal(box.field.value, text, 'una respuesta atrasada no borra lo que se escribió después');

  await press(box.send);
  await reopen();
  await typeInto(box.field, '');
  await typeInto(box.field, text);
  await press(box.send);
  assert.equal(new Set(ids).size, 4, 'el mismo texto, escrito de nuevo, es otro mensaje');
});
