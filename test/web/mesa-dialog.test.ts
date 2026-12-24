import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal, RequestError } from '../../src/server/errors.ts';
import type { MetasalaStatus, Room } from '../../src/shared/types.ts';
import { following, mount, readable, settled, typeInto, web } from './mount.ts';

const { MetasalaDialog } = await web<typeof import('../../src/web/MetasalaDialog.tsx')>('MetasalaDialog.tsx');

interface Shown {
  room: Room;
  status: MetasalaStatus | null;
}

const loose = { id: 'plan', participants: [] } as unknown as Room;
const linked = { id: 'plan', participants: [{ guest: true, convenes: true }] } as unknown as Room;
const host: MetasalaStatus = {
  role: 'host',
  connected: true,
  problem: null,
  outlet: { ready: true, problem: null },
  voices: [
    { id: 'voz-ana', name: 'Sala-de-Ana', joined: true },
    { id: 'voz-beto', name: 'Sala-de-Beto', joined: false },
  ],
};
// Como llega del servidor: el problema que arma él, pasado por JSON.
const arrived = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const member: MetasalaStatus = { role: 'member', connected: false, problem: arrived(refusal(502, 'metasala_invitation_expired').problem), outlet: null, voices: [] };

function network(t: TestContext) {
  const sent: { call: string; body: object }[] = [];
  let next = { status: 200, body: {} as object };
  t.mock.method(globalThis, 'fetch', async (url: string, { method, body }: { method: string; body: string }) => {
    sent.push({ call: `${method} ${url}`, body: JSON.parse(body) });
    return Response.json(next.body, { status: next.status });
  });
  return { sent, answer: (body: object, status = 200) => void (next = { status, body }) };
}

async function stage(t: TestContext, first: Shown) {
  const calls: string[] = [];
  let set!: (next: Shown) => void;
  function Stage() {
    const [{ room, status }, setShown] = useState(first);
    set = setShown;
    return createElement(MetasalaDialog, {
      room,
      status,
      onClose: () => void calls.push('close'),
      onEntered: () => void calls.push('entered'),
      onLeft: () => void calls.push('left'),
      onStatus: (next: MetasalaStatus) => {
        calls.push('status');
        setShown({ room, status: next });
      },
    });
  }
  const { container } = await mount(t, createElement(Stage));
  const buttons = () => [...container.querySelectorAll('button')];
  return {
    container,
    calls,
    show: (next: Shown) => act(() => set(next)),
    says: () => readable(container),
    button: (text: string) => buttons().find((each) => each.textContent === text)!,
    labelled: (label: string) => buttons().find((each) => each.getAttribute('aria-label') === label)!,
    alert: () => container.querySelector('[role="alert"]')?.textContent ?? null,
    state: () => container.querySelector('p[role="status"]')!.textContent,
  };
}

const press = async (button: Element) => {
  await act(async () => (button as HTMLElement).click());
  await settled();
};

test('en una sala sin mesa, el diálogo para crear una o sumarse cambia con el idioma y conserva el código pegado', async (t) => {
  const speak = following(t);
  const { sent, answer } = network(t);
  const { container, calls, show, says, button, alert } = await stage(t, { room: loose, status: null });
  const code = container.querySelector('textarea')!;

  assert.deepEqual(says(), [
    'Conectar con otras salas',
    'Cerrar',
    'Crear una mesa',
    'Una mesa une esta sala con las de otras personas. Cada sala participa con una sola voz, y a la mesa sube solo lo que vos escribís o mandás.',
    'Es una función en prueba: mientras la mesa exista, esta PC queda accesible desde internet para las salas que invites, y la dirección cambia cada vez que abrís Salas.',
    'Crear una mesa',
    'Sumarte a una mesa',
    'Pegá el código que te pasaron',
    'mesa-…',
    'Unirse',
  ]);
  assert.equal(button('Unirse').disabled, true);

  code.focus();
  await typeInto(code, 'mesa-abc');
  await speak('en');
  assert.deepEqual(says(), [
    'Connect with other rooms',
    'Close',
    'Create a table',
    "A table joins this room with other people's rooms. Each room takes part with a single voice, and only what you write or send goes up to the table.",
    'It is a feature in testing: while the table exists, this PC is reachable from the internet for the rooms you invite, and the address changes every time you open Salas.',
    'Create a table',
    'Join a table',
    'Paste the code you were given',
    'mesa-…',
    'Join',
  ]);
  assert.equal(container.querySelector('textarea'), code);
  assert.equal(document.activeElement, code);
  assert.equal(code.value, 'mesa-abc');

  answer({ message: 'Esta sala ya pertenece a una mesa. Para cambiarla, salí antes de esa.', code: 'metasala_already' }, 409);
  await press(container.querySelector('button.primary')!);
  assert.deepEqual(sent, [{ call: 'POST /api/rooms/plan/metasala', body: {} }]);
  assert.equal(alert(), 'This room is already joined to a table. To switch tables, leave the current one first.');

  answer({ message: 'Ese código de invitación no es válido. Copialo entero, como te lo pasaron.', code: 'metasala_code_invalid' }, 400);
  await press(button('Join'));
  assert.deepEqual(sent[1], { call: 'POST /api/rooms/plan/metasala/join', body: { code: 'mesa-abc' } });
  assert.equal(alert(), "That invitation code isn't valid. Copy all of it, just as you were given it.");
  await speak('es');
  assert.equal(alert(), 'Ese código de invitación no es válido. Copialo entero, como te lo pasaron.');
  assert.equal(code.value, 'mesa-abc');

  answer({ status: member });
  await press(button('Unirse'));
  assert.equal(alert(), null);
  assert.deepEqual([calls, button('Unirse').disabled], [[], true]);
  await show({ room: linked, status: null });
  assert.deepEqual(calls, ['entered']);
  await press(button('Cerrar'));
  assert.deepEqual(calls, ['entered', 'close']);
});

test('quien creó la mesa invita, renueva un código, quita una sala y sale, en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const { sent, answer } = network(t);
  const { container, calls, show, says, button, labelled, alert, state } = await stage(t, { room: linked, status: host });
  const guest = container.querySelector('#mesa-guest') as HTMLInputElement;
  const invitation = () => readable(container.querySelector('[aria-labelledby="mesa-invite-title"]')!).slice(5);
  const invited = () => container.querySelector('[aria-labelledby="mesa-invite-title"] strong')!.parentElement!.innerHTML;
  const copyLabel = () => container.querySelector('[aria-labelledby="mesa-invite-title"] [aria-live]')!.textContent;
  const voices = () => [...container.querySelectorAll('.voices li > span:first-child')].map((voice) => voice.innerHTML);
  const copied = t.mock.method(navigator.clipboard, 'writeText', async () => {});

  assert.equal(document.activeElement, guest);
  assert.equal(state(), 'Esta sala creó la mesa. ');
  assert.deepEqual(says(), [
    'Mesa',
    'Cerrar',
    'Esta sala creó la mesa.',
    'Invitar a otra sala',
    'Las otras salas ya pueden conectarse.',
    'Nombre de la sala que invitás',
    'Sala de Ana',
    'Crear invitación',
    'Salas invitadas',
    ...['Sala-de-Ana', 'está en la mesa', 'Crear un código nuevo para Sala-de-Ana', 'Código nuevo', 'Quitar a Sala-de-Ana de la mesa', 'Quitar'],
    ...['Sala-de-Beto', 'todavía no entró', 'Crear un código nuevo para Sala-de-Beto', 'Código nuevo', 'Quitar a Sala-de-Beto de la mesa', 'Quitar'],
    'Un código nuevo anula el anterior de esa sala. Quitarla le cierra la entrada: para volver hay que invitarla de nuevo, y entra como una sala nueva.',
    'Salir',
    'La mesa se cierra para todas las salas: sus códigos dejan de valer y no se puede volver a abrir.',
    'Salir de la mesa',
  ]);
  assert.equal(button('Crear invitación').disabled, true);
  assert.deepEqual(voices(), [
    '<strong><bdi>Sala-de-Ana</bdi></strong> <span class="muted">está en la mesa</span>',
    '<strong><bdi>Sala-de-Beto</bdi></strong> <span class="muted">todavía no entró</span>',
  ]);

  await typeInto(guest, 'Sala de Caro');
  await speak('en');
  assert.deepEqual(says(), [
    'Table',
    'Close',
    'This room created the table.',
    'Invite another room',
    'Other rooms can connect now.',
    "Name of the room you're inviting",
    "Ana's room",
    'Create invitation',
    'Invited rooms',
    ...['Sala-de-Ana', 'is at the table', 'Create a new code for Sala-de-Ana', 'New code', 'Remove Sala-de-Ana from the table', 'Remove'],
    ...['Sala-de-Beto', "hasn't joined yet", 'Create a new code for Sala-de-Beto', 'New code', 'Remove Sala-de-Beto from the table', 'Remove'],
    "A new code cancels that room's previous one. Removing the room closes its way in: to come back it has to be invited again, and it joins as a new room.",
    'Leave',
    "The table closes for every room: their codes stop working and it can't be reopened.",
    'Leave the table',
  ]);
  assert.deepEqual([document.activeElement, guest.value], [guest, 'Sala de Caro']);
  assert.deepEqual(voices(), [
    '<strong><bdi>Sala-de-Ana</bdi></strong> <span class="muted">is at the table</span>',
    '<strong><bdi>Sala-de-Beto</bdi></strong> <span class="muted">hasn\'t joined yet</span>',
  ]);

  answer({ code: 'mesa-de-caro', name: 'Sala-de-Caro' });
  await press(button('Create invitation'));
  assert.deepEqual(sent, [{ call: 'POST /api/rooms/plan/metasala/invitations', body: { name: 'Sala de Caro' } }]);
  assert.equal(
    invited(),
    'Give this code to <strong>Sala-de-Caro</strong> through a private channel: whoever has it sits at the table under that name. If you close and reopen Salas, the address changes and you have to create the invitation again.',
  );
  assert.deepEqual(invitation().slice(3), ['Invitation code', 'Copy code']);
  assert.equal(container.querySelector<HTMLTextAreaElement>('textarea.mono')!.value, 'mesa-de-caro');
  await speak('es');
  assert.equal(
    invited(),
    'Pasale este código a <strong>Sala-de-Caro</strong> por un canal privado: quien lo tenga se sienta a la mesa con ese nombre. Si cerrás y volvés a abrir Salas, la dirección cambia y hay que crear la invitación de nuevo.',
  );
  assert.deepEqual(invitation().slice(3), ['Código de invitación', 'Copiar código']);

  answer({ code: 'mesa-de-beto', name: 'Sala-de-Beto' });
  await press(labelled('Crear un código nuevo para Sala-de-Beto'));
  assert.deepEqual(sent[1], { call: 'POST /api/rooms/plan/metasala/invitations', body: { voiceId: 'voz-beto' } });
  assert.deepEqual([invitation()[1], container.querySelector<HTMLTextAreaElement>('textarea.mono')!.value], ['Sala-de-Beto', 'mesa-de-beto']);

  // Con el reloj de la prueba: con el de verdad, si el proceso se demora el aviso vence solo y fuera de un act.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await act(async () => button('Copiar código').click());
  assert.deepEqual(copied.mock.calls.map((call) => call.arguments), [['mesa-de-beto']]);
  assert.equal(copyLabel(), 'Copiado');
  await act(async () => t.mock.timers.tick(2000));
  assert.equal(copyLabel(), 'Copiar código');
  t.mock.timers.reset();

  answer({ message: 'Esa sala no está en esta mesa.', code: 'metasala_voice_missing' }, 404);
  await press(labelled('Quitar a Sala-de-Ana de la mesa'));
  assert.equal(sent[2]!.call, 'DELETE /api/rooms/plan/metasala/voices/voz-ana');
  assert.deepEqual([alert(), calls, invitation()[1]], ['Esa sala no está en esta mesa.', [], 'Sala-de-Beto']);
  await speak('en');
  assert.equal(alert(), "That room isn't at this table.");

  answer({ status: { ...host, voices: host.voices.slice(0, 1) } });
  await press(labelled('Remove Sala-de-Beto from the table'));
  assert.equal(sent[3]!.call, 'DELETE /api/rooms/plan/metasala/voices/voz-beto');
  assert.deepEqual([alert(), calls, invitation(), labelled('Remove Sala-de-Beto from the table')], [null, ['status'], [], undefined]);

  await show({ room: linked, status: { ...host, outlet: { ready: false, problem: null } } });
  const waiting = container.querySelector('[aria-labelledby="mesa-invite-title"] p')!;
  assert.deepEqual([waiting.textContent, waiting.className], ['Making this table reachable from the internet…', 'error']);
  assert.deepEqual([button('Create invitation').disabled, labelled('Create a new code for Sala-de-Ana').disabled], [true, true]);
  await speak('es');
  assert.equal(waiting.textContent, 'Abriendo la salida a internet…');
  const closed = (problem: MetasalaStatus['problem']) => show({ room: linked, status: { ...host, outlet: { ready: false, problem } } });
  await closed(arrived(refusal(409, 'metasala_outlet_cut').problem));
  assert.equal(waiting.textContent, 'Se cortó la salida a internet. Reintentando.');
  await closed(arrived(refusal(409, 'metasala_outlet_failed', { detail: 'spawn EACCES' }).problem));
  assert.equal(waiting.textContent, 'No se pudo abrir la salida a internet: spawn EACCES');
  await speak('en');
  assert.equal(waiting.textContent, "Couldn't make the table reachable from the internet: spawn EACCES");
  await closed(arrived(refusal(409, 'metasala_outlet_missing').problem));
  assert.equal(
    waiting.textContent,
    "Couldn't find cloudflared, the program that makes the table reachable from the internet. If you installed Salas, install it again. If you run it from the source code, install cloudflared.",
  );
  await closed(arrived(refusal(409, 'metasala_door_failed', { detail: 'sin túnel' }).problem));
  assert.equal(waiting.textContent, "Couldn't open the entrance for other rooms: sin túnel");
  await closed({ message: '' });
  assert.deepEqual([waiting.textContent, waiting.className], ['', 'error']);
  await speak('es');

  answer({ status: null });
  await press(button('Salir de la mesa'));
  assert.deepEqual([sent[4], calls], [{ call: 'DELETE /api/rooms/plan/metasala', body: {} }, ['status', 'left']]);
});

test('una sala sentada a la mesa de otra ve su estado y cómo reconectar, en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  network(t);
  const { container, show, says, state } = await stage(t, { room: linked, status: member });

  assert.equal(state(), 'Esta sala está sentada a la mesa de otra. La invitación ya no vale. Pedile una nueva a quien creó la mesa.');
  assert.deepEqual(says(), [
    'Mesa',
    'Cerrar',
    'Esta sala está sentada a la mesa de otra.',
    'La invitación ya no vale. Pedile una nueva a quien creó la mesa.',
    'Reconectar',
    'Si te pasaron un código nuevo, pegalo acá: la conversación sigue donde estaba',
    'mesa-…',
    'Reconectar',
    'Salir',
    'La sala deja de recibir lo que se diga en la mesa. Para volver hace falta una invitación nueva.',
    'Salir de la mesa',
  ]);
  await speak('en');
  assert.deepEqual(says(), [
    'Table',
    'Close',
    "This room is seated at another room's table.",
    'The invitation is no longer valid. Ask whoever created the table for a new one.',
    'Reconnect',
    'If you were given a new code, paste it here: the conversation picks up where it left off',
    'mesa-…',
    'Reconnect',
    'Leave',
    'The room stops receiving what is said at the table. Coming back takes a new invitation.',
    'Leave the table',
  ]);

  const told = async (problem: MetasalaStatus['problem']) => {
    await show({ room: linked, status: { ...member, connected: problem === null, problem: arrived(problem) } });
    const html = () => container.querySelector('p[role="status"]')!.innerHTML;
    const english = html();
    await speak('es');
    const spanish = html();
    await speak('en');
    return [spanish, english];
  };
  const seated = (spanish: string, english: string) => [
    `Esta sala está sentada a la mesa de otra. ${spanish}`,
    `This room is seated at another room's table. ${english}`,
  ];
  const error = (text: string) => `<span class="error">${text}</span>`;
  assert.deepEqual(await told(refusal(503, 'metasala_connecting').problem), seated(error('Conectando…'), error('Connecting…')));
  assert.deepEqual(
    await told(refusal(409, 'metasala_lower_waiting', { reason: refusal(409, 'post_muted') }).problem),
    seated(
      error('Lo que baja está esperando: Estás en silencio en esta sala: no se publicó. Podés seguir leyendo.'),
      error("What comes down from the table is waiting. You're muted in this room: the message wasn't posted. You can keep reading."),
    ),
  );
  const said = 'Esa sala no recibe a nadie más.';
  assert.deepEqual(await told(new RequestError(502, said).problem), seated(error(said), error(said)));
  const waiting = error(`Lo que baja está esperando: ${said}`);
  assert.deepEqual(await told(refusal(409, 'metasala_lower_waiting', { reason: new RequestError(409, said) }).problem), seated(waiting, waiting));
  assert.deepEqual(await told({ message: '' }), seated('', ''));
  assert.deepEqual(await told(null), seated('', ''));
});
