import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Participant, Room, RoomRules, Run } from '../src/shared/types.ts';
import { describeAgent, describeRemoval } from '../src/web/agentState.ts';
import { describeActivity, describeStatus } from '../src/web/statusText.ts';

const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const startedAt = '2026-12-19T11:59:44.000Z';
const agent = (name: string, over: Partial<Participant> = {}): Participant => ({
  id: name, name, adapter: 'codex', model: null, color: null, muted: false, role: null, ...over,
});
const rules: RoomRules = { responders: 'mentioned', maxAgentMessagesPerRound: 6, unlimited: false, metasalaLiftsLimit: false };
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

test('de cada agente de la app dice qué hace ahora', () => {
  const said = (over: Partial<Room> = {}, changes: Partial<Participant> = {}) => describeAgent(room(over), agent('Ana', changes), NOW);
  assert.equal(said(), 'Codex. Esperando mención');
  assert.equal(said({ rules: { ...rules, responders: 'all' } }), 'Codex. En espera');
  assert.equal(said({ turn }), 'Codex. Pensando');
  assert.equal(said({ queue: ['Ana', 'Beto'] }), 'Codex. Primero en la cola');
  assert.equal(said({ queue: ['Beto', 'Ana'] }), 'Codex. En cola');
  assert.equal(said({ run: run('pending'), editor: 'Ana' }), 'Codex. Edita el repo. Espera tu permiso');
  assert.equal(said({ run: run('running') }), 'Codex. Esperando mención');
  assert.equal(said({ queue: ['Ana'] }, { muted: true }), 'Codex. En silencio');
});

test('no repite el programa si ya está en el nombre', () => {
  assert.equal(describeAgent(room(), agent('Codex'), NOW), 'Esperando mención');
  assert.equal(describeAgent(room(), agent('codex-2'), NOW), 'Esperando mención');
  assert.equal(describeAgent(room(), agent('Claude', { adapter: 'claude-code' }), NOW), 'Esperando mención');
  assert.equal(describeAgent(room(), agent('Claude'), NOW), 'Codex. Esperando mención');
});

test('de uno conectado por su cuenta dice si está escuchando', () => {
  const said = (changes: Partial<Participant>, over: Partial<Room> = {}) => describeAgent(room(over), agent('Ana', { adapter: 'external', ...changes }), NOW);
  assert.equal(said({ presence: { waiting: true, lastContactAt: startedAt } }), 'Conectado por su cuenta. Escuchando');
  assert.equal(said({ presence: { waiting: false, lastContactAt: null } }), 'Conectado por su cuenta. Sin escuchar, sin actividad registrada');
  assert.equal(said({}), 'Conectado por su cuenta. Sin escuchar');
  assert.equal(said({ muted: true, presence: { waiting: true, lastContactAt: null } }), 'Conectado por su cuenta. En silencio');
  assert.equal(said({ presence: { waiting: true, lastContactAt: null } }, { editor: 'Ana' }), 'Conectado por su cuenta. Edita el repo. Escuchando');
});

test('al quitar un agente dice qué se corta y qué pasa si vuelve', () => {
  const said = (over: Partial<Room> = {}, adapter = 'codex') => describeRemoval(room(over), agent('Ana', { adapter }));
  assert.equal(said(), 'Si lo volvés a sumar, empieza una conversación nueva.');
  assert.equal(said({ turn, editor: 'Ana' }), 'Se corta su turno y deja de editar el repo. Si lo volvés a sumar, empieza una conversación nueva.');
  assert.equal(said({ run: run('running') }, 'external'), 'Se corta el comando que pidió. Puede volver a entrar: lo que lo frena es silenciarlo.');
  assert.equal(
    said({ turn: { ...turn, agentId: 'Beto' }, editor: 'Beto', run: run('pending') }, 'external'),
    'Puede volver a entrar: lo que lo frena es silenciarlo.',
  );
});
