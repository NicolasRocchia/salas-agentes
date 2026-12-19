import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Participant, Room, RoomRules, Run } from '../src/shared/types.ts';
import { describeActivity, describeStatus } from '../src/web/statusText.ts';

const startedAt = '2026-12-19T11:59:44.000Z';
const agent = (name: string, over: Partial<Participant> = {}): Participant => ({
  id: name, name, adapter: 'codex', model: null, color: null, muted: false, role: null, ...over,
});
const rules: RoomRules = { responders: 'mentioned', maxAgentMessagesPerRound: 6, unlimited: false };
const room = (over: Partial<Room> = {}) => ({
  status: 'idle', paused: false, rules, roundMessages: 0, turn: null, blind: null, queue: [], run: null, editor: null,
  participants: [agent('Ana'), agent('Beto'), agent('Caro')], ...over,
}) as Room;
const turn = { id: 't', agentId: 'Ana', startedAt };
const run = (state: Run['state']) => ({ id: 'c', state, requestedBy: 'Ana', command: 'npm test', startedAt }) as Run;

test('una sala tranquila no dice nada', () => {
  assert.equal(describeStatus(room()), null);
  assert.equal(describeStatus(room({ roundMessages: 3, queue: ['Ana'] })), null);
});

test('mientras alguien piensa, dice quién sigue y cuántos mensajes van', () => {
  const said = (over: Partial<Room> = {}) => describeStatus(room({ status: 'running', turn, ...over }));
  assert.equal(said(), '');
  assert.equal(said({ roundMessages: 1 }), 'Va 1 de 6 mensajes.');
  assert.equal(said({ roundMessages: 3, queue: ['Beto'] }), 'Sigue Beto. Van 3 de 6 mensajes.');
  assert.equal(said({ roundMessages: 3, queue: ['Beto', 'Caro'] }), 'Siguen Beto y Caro. Van 3 de 6 mensajes.');
  assert.equal(said({ roundMessages: 1, rules: { ...rules, unlimited: true } }), 'Va 1 mensaje, sin tope.');
  assert.equal(said({ roundMessages: 40, rules: { ...rules, unlimited: true } }), 'Van 40 mensajes, sin tope.');
  assert.equal(said({ paused: true, roundMessages: 2 }), 'La pausa empieza cuando termine este turno. Van 2 de 6 mensajes.');
  assert.equal(said({ blind: { Ana: 'thinking', Beto: 'pending' }, queue: ['Beto'] }), 'Ronda a ciegas. Sigue Beto.');
});

test('lo que frena la sala dice cómo seguir, sin contar mensajes', () => {
  assert.equal(describeStatus(room({ paused: true, roundMessages: 2 })), 'Podés escribir: los agentes responden cuando reanudes la sala.');
  assert.equal(describeStatus(room({ status: 'stopped' })), 'Escribí algo para que los agentes sigan.');
  assert.equal(describeStatus(room({ status: 'limit', roundMessages: 6 })), 'Escribí algo para que los agentes sigan.');
  assert.equal(
    describeStatus(room({ status: 'limit', roundMessages: 6, queue: ['Beto'] })),
    'Sigue Beto si en Ajustes quitás el tope o lo subís a más de 6. Si escribís algo, empieza otra ronda.',
  );
  assert.equal(
    describeStatus(room({ paused: true, status: 'limit', queue: ['Beto'] })),
    'Para que los agentes sigan, reanudá la sala y después escribí algo, o subí o quitá el tope en Ajustes.',
  );
  assert.equal(describeStatus(room({ paused: true, status: 'stopped' })), 'Para que los agentes sigan, reanudá la sala y después escribí algo.');
  assert.equal(
    describeStatus(room({ blind: { Ana: 'answered', Beto: 'failed' } })),
    'Ronda a ciegas: falta la respuesta de Beto. Reintentá el turno, o escribí algo para cerrarla.',
  );
});

test('el botón que lleva al final dice solo lo que está en marcha', () => {
  assert.equal(describeActivity(room({ turn })), 'Ana está pensando');
  assert.equal(describeActivity(room({ run: run('running') })), 'Corriendo un comando');
  assert.equal(describeActivity(room({ turn, run: run('running') })), 'Ana está pensando');
  for (const quiet of [room(), room({ paused: true }), room({ status: 'limit' }), room({ status: 'stopped' }), room({ run: run('pending') })]) {
    assert.equal(describeActivity(quiet), null);
  }
});
