import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage, texts } from '../src/shared/texts/index.ts';
import { describeStep, isWaiting, SLOW_MS, stepOf, withChanges, type Attempt, type Step } from '../src/web/invitation.ts';

const START = Date.parse('2026-12-18T12:00:00.000Z');
const expiresAt = new Date(START + 600_000).toISOString();
const attempt = (fields: Partial<Attempt> = {}): Attempt => ({
  clientId: 'a',
  how: 'copied',
  ticket: { code: 'c', expiresAt },
  status: null,
  problem: null,
  startedAt: START,
  copy: 'done',
  ...fields,
});
const joined = (present: boolean): Attempt['status'] => ({
  state: 'joined',
  expiresAt,
  agent: { id: '1', name: 'Ana', present, waiting: false, lastContactAt: null },
});

test('una invitación pasa de prepararse a esperar, y avisa si tarda', () => {
  assert.equal(stepOf(attempt({ ticket: null }), START), 'creating');
  assert.equal(stepOf(attempt(), START + SLOW_MS), 'waiting');
  assert.equal(stepOf(attempt(), START + SLOW_MS + 1), 'slow');
  assert.equal(stepOf(attempt({ status: { state: 'pending', expiresAt } }), START + 1), 'waiting');
  assert.ok(isWaiting('slow') && isWaiting('waiting') && !isWaiting('joined'));
});

test('vence por el servidor o por el reloj, y no espera más', () => {
  assert.equal(stepOf(attempt({ status: { state: 'expired', expiresAt } }), START), 'expired');
  assert.equal(stepOf(attempt(), START + 600_000), 'expired');
  assert.equal(stepOf(attempt({ problem: 'gone' }), START), 'gone');
  assert.equal(stepOf(attempt({ ticket: null, problem: 'full' }), START), 'full');
});

test('con la consulta cortada, el intento sigue en espera', () => {
  assert.equal(stepOf(attempt({ problem: 'offline' }), START + 1), 'waiting');
});

test('entró se distingue de entró y ya salió, aunque después falle la consulta', () => {
  assert.equal(stepOf(attempt({ status: joined(true) }), START + 700_000), 'joined');
  assert.equal(stepOf(attempt({ status: joined(false) }), START), 'left');
  assert.equal(stepOf(attempt({ status: joined(true), problem: 'gone' }), START), 'joined');
});

test('una respuesta atrasada no deshace un ingreso ya confirmado', () => {
  const confirmed = attempt({ status: joined(true) });
  assert.equal(stepOf(withChanges(confirmed, { status: { state: 'pending', expiresAt } }), START), 'joined');
  assert.equal(stepOf(withChanges(confirmed, { status: { state: 'expired', expiresAt } }), START), 'joined');
  assert.equal(stepOf(withChanges(confirmed, { status: joined(false) }), START), 'left');
  assert.equal(stepOf(withChanges(attempt(), { status: joined(true) }), START), 'joined');
});

test('cada camino dice lo suyo mientras espera y al terminar, en el idioma de la pantalla', (t) => {
  t.after(() => setLanguage('es'));
  const said = (fields: Partial<Attempt>, step: Step) => describeStep(texts().invitation, attempt(fields), step);
  const all = () => [
    said({ ticket: null }, 'creating'),
    said({ copy: 'pending' }, 'waiting'),
    said({}, 'waiting'),
    said({ copy: 'again' }, 'waiting'),
    said({ copy: 'failed' }, 'waiting'),
    said({ how: 'opened', copy: 'pending' }, 'waiting'),
    said({}, 'slow'),
    said({ how: 'opened' }, 'slow'),
    said({ status: joined(true) }, 'joined'),
    said({ status: joined(false) }, 'left'),
    said({}, 'expired'),
    said({}, 'gone'),
    said({}, 'full'),
  ];
  assert.deepEqual(all(), [
    'Preparando la invitación…',
    'La invitación está lista, pero todavía no se copió.',
    'Invitación copiada. Pegala en tu chat. Esperando que entre…',
    'Copiada otra vez. Pegala en tu chat. Esperando que entre…',
    'No se pudo copiar. Copiala a mano y pegala en tu chat. Esperando que entre…',
    'Abriendo la ventana. Esperando que entre…',
    'Todavía no entró. Fijate si pegaste la invitación y si tu chat ve a Salas.',
    'Todavía no entró. Fijate si el chat te pide confirmar la carpeta o iniciar sesión.',
    '✓ Entró Ana.',
    'Ana entró, pero ya no está en la sala.',
    'La invitación venció.',
    'Esta invitación ya no sirve.',
    'Hay muchas invitaciones sin usar. Esperá unos minutos y probá de nuevo.',
  ]);
  setLanguage('en');
  assert.deepEqual(all(), [
    'Preparing the invitation…',
    "The invitation is ready, but it hasn't been copied yet.",
    'Invitation copied. Paste it into your chat. Waiting for it to join…',
    'Copied again. Paste it into your chat. Waiting for it to join…',
    "Couldn't copy it. Copy it by hand and paste it into your chat. Waiting for it to join…",
    'Opening the window. Waiting for it to join…',
    "It hasn't joined yet. Check whether you pasted the invitation and whether your chat can see Salas.",
    "It hasn't joined yet. Check whether the chat is asking you to confirm the folder or to sign in.",
    '✓ Ana joined.',
    'Ana joined, but is no longer in the room.',
    'The invitation expired.',
    'This invitation is no longer valid.',
    'There are too many unused invitations. Wait a few minutes and try again.',
  ]);
});
