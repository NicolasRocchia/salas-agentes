import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage } from '../src/shared/texts/index.ts';
import type { Participant, Room, RoomRules, Run, TurnStep } from '../src/shared/types.ts';
import { chipOf, describeAgent, describeRemoval } from '../src/web/agentState.ts';
import { describeActivity, describeStatus, describeStep, heldActions } from '../src/web/statusText.ts';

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
  assert.equal(describeStatus(room({ paused: true, roundMessages: 2 })), 'En pausa. Podés escribir: los agentes responden cuando la reanudes.');
  assert.equal(describeStatus(room({ status: 'stopped' })), 'Escribí algo para que los agentes sigan.');
  assert.equal(describeStatus(room({ status: 'limit', roundMessages: 6 })), 'Escribí algo para que los agentes sigan.');
  assert.equal(
    describeStatus(room({ status: 'limit', roundMessages: 6, queue: ['Beto'] })),
    'Ronda llena: van 6 de 6 mensajes. Sigue Beto. Si escribís algo, empieza otra ronda.',
  );
  assert.equal(
    describeStatus(room({ status: 'limit', roundMessages: 1, rules: { ...rules, maxAgentMessagesPerRound: 1 }, queue: ['Beto', 'Caro'] })),
    'Ronda llena: va 1 de 1 mensajes. Siguen Beto y Caro. Si escribís algo, empieza otra ronda.',
  );
  assert.equal(
    describeStatus(room({ paused: true, status: 'limit', queue: ['Beto'] })),
    'En pausa, con la ronda llena. Para que los agentes sigan, reanudá la sala y después escribí algo, o subí o quitá el tope.',
  );
  assert.equal(describeStatus(room({ paused: true, status: 'stopped' })), 'En pausa. Para que los agentes sigan, reanudá la sala y después escribí algo.');
  assert.equal(
    describeStatus(room({ blind: { Ana: 'answered', Beto: 'failed' } })),
    'Ronda a ciegas: falta la respuesta de Beto. Reintentá el turno, o escribí algo para cerrarla.',
  );
});

test('la línea de estado ofrece lo que destraba la sala sin escribir', () => {
  const offered = (over: Partial<Room>) => heldActions(room(over));
  assert.deepEqual(offered({}), []);
  assert.deepEqual(offered({ status: 'stopped' }), []);
  assert.deepEqual(offered({ paused: true }), [{ kind: 'resume' }]);
  assert.deepEqual(offered({ paused: true, status: 'limit', roundMessages: 6, queue: ['Beto'] }), [{ kind: 'resume' }]);
  // La pausa empieza al terminar el turno: mientras tanto no hay nada que destrabar.
  assert.deepEqual(offered({ paused: true, status: 'running', turn }), []);
  assert.deepEqual(offered({ status: 'limit', roundMessages: 6, queue: ['Beto'] }), [
    { kind: 'more', count: 6, rules: { maxAgentMessagesPerRound: 12 } },
    { kind: 'unlimited', rules: { unlimited: true } },
  ]);
  // Sin nadie esperando, subir el tope no arranca nada.
  assert.deepEqual(offered({ status: 'limit', roundMessages: 6 }), []);
});

test('seguir un poco más nunca pasa del máximo que admiten las reglas', () => {
  const offered = (max: number, roundMessages = max) =>
    heldActions(room({ status: 'limit', roundMessages, queue: ['Beto'], rules: { ...rules, maxAgentMessagesPerRound: max } }));
  assert.deepEqual(offered(20)[0], { kind: 'more', count: 10, rules: { maxAgentMessagesPerRound: 30 } });
  assert.deepEqual(offered(30), [{ kind: 'unlimited', rules: { unlimited: true } }]);
  // Si bajaron el tope con la ronda empezada, se cuenta desde lo que ya se dijo.
  assert.deepEqual(offered(4, 9)[0], { kind: 'more', count: 4, rules: { maxAgentMessagesPerRound: 13 } });
});

const stepSaid = (step: TurnStep) =>
  describeStep(step, (target) => ({ target }))?.map(({ part }) => (typeof part === 'string' ? part : `[${part.target}]`)).join('') ?? null;

test('del último paso del agente dice qué hizo y sobre qué', () => {
  assert.equal(stepSaid({ tool: 'repo_read', target: 'src/cache.ts' }), 'leyó [src/cache.ts]');
  assert.equal(stepSaid({ tool: 'repo_list', target: null }), 'listó los archivos del repo');
  assert.equal(stepSaid({ tool: 'repo_list', target: 'src' }), 'listó [src]');
  assert.equal(stepSaid({ tool: 'repo_search', target: 'ttl' }), 'buscó en el repo [«ttl»]');
  assert.equal(stepSaid({ tool: 'doc_patch', target: 'Plan' }), 'editó en el documento la sección [Plan]');
  assert.equal(stepSaid({ tool: 'send', target: null }), 'publicó su respuesta');
  assert.equal(stepSaid({ tool: 'repo_read', target: 'a/'.repeat(60) }), `leyó [${'a/'.repeat(29)}a…]`);
  assert.equal(stepSaid({ tool: 'repo_read', target: null }), null);
  assert.equal(stepSaid({ tool: 'otra' as never, target: null }), null);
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
  assert.equal(describeAgent(room({ run: run('pending') }), agent('Beto'), NOW), 'Codex. Esperando mención');
  assert.equal(said({ queue: ['Ana'] }, { muted: true }), 'Codex. En silencio');
});

test('en la cabecera cada agente lleva una sola palabra de estado', () => {
  const chip = (over: Partial<Room> = {}, changes: Partial<Participant> = {}) => chipOf(room(over), agent('Ana', changes));
  assert.deepEqual(chip(), { tag: null, dot: 'on' });
  assert.deepEqual(chip({ editor: 'Ana' }), { tag: 'edita', dot: 'on' });
  assert.deepEqual(chip({ editor: 'Ana', run: run('pending') }), { tag: 'espera tu permiso', dot: 'on' });
  assert.deepEqual(chipOf(room({ run: run('pending') }), agent('Beto')), { tag: null, dot: 'on' });
  assert.deepEqual(chip({ editor: 'Ana', queue: ['Ana', 'Beto'] }), { tag: 'sigue', dot: 'on' });
  assert.deepEqual(chip({ queue: ['Beto', 'Ana'] }), { tag: 'en cola', dot: 'on' });
  assert.deepEqual(chip({ queue: ['Ana'] }, { muted: true }), { tag: 'en silencio', dot: 'away' });
  assert.deepEqual(chip({ turn, editor: 'Ana', queue: ['Beto'] }, { muted: true }), { tag: 'pensando', dot: 'thinking' });
  const external = (presence: Participant['presence']) => chip({}, { adapter: 'external', ...(presence && { presence }) });
  assert.deepEqual(external({ waiting: true, lastContactAt: null }), { tag: null, dot: 'on' });
  assert.deepEqual(external({ waiting: false, lastContactAt: startedAt }), { tag: 'sin escuchar', dot: 'away' });
  assert.deepEqual(external(undefined), { tag: 'sin escuchar', dot: 'away' });
  assert.deepEqual(chip({ editor: 'Ana' }, { adapter: 'external' }), { tag: 'edita', dot: 'away' });
});

test('la mesa no figura como alguien que dejó de escuchar', () => {
  const mesa = agent('Mesa', { adapter: 'external', guest: true, convenes: true, presence: { waiting: false, lastContactAt: null } });
  assert.deepEqual(chipOf(room(), mesa), { tag: null, dot: 'on' });
  assert.deepEqual(chipOf(room(), { ...mesa, muted: true }), { tag: 'en silencio', dot: 'away' });
  assert.equal(describeAgent(room(), mesa, NOW), 'Invitado de otra sala. Lee todo lo que se escribe acá y puede darles la palabra a tus agentes');
  const { convenes: _, ...guest } = mesa;
  assert.deepEqual(chipOf(room(), guest), { tag: 'sin escuchar', dot: 'away' });
  assert.equal(describeAgent(room(), guest, NOW), 'Invitado de otra sala. Lee todo lo que se escribe acá. Sin escuchar, sin actividad registrada');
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
  assert.equal(describeRemoval(room(), agent('Ana', { adapter: 'external', guest: true })), 'No puede volver a entrar con la misma credencial.');
});

test('de cada agente dice lo mismo en inglés: en la lista, en la cabecera y al quitarlo', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const said = (over: Partial<Room> = {}, changes: Partial<Participant> = {}) => describeAgent(room(over), agent('Ana', changes), NOW);
  const external = { adapter: 'external' };
  const guest = { ...external, guest: true as const };
  assert.deepEqual(
    [
      said(),
      said({ rules: { ...rules, responders: 'all' } }),
      said({ turn }),
      said({ queue: ['Ana', 'Beto'] }),
      said({ queue: ['Beto', 'Ana'] }),
      said({ run: run('pending'), editor: 'Ana' }),
      said({}, { muted: true }),
      said({}, external),
      said({}, { ...external, presence: { waiting: true, lastContactAt: null } }),
      said({}, guest),
      said({}, { ...guest, convenes: true }),
    ],
    [
      'Codex. Waiting for a mention',
      'Codex. Waiting',
      'Codex. Thinking',
      'Codex. First in the queue',
      'Codex. In the queue',
      'Codex. Edits the repo. Waiting for your permission',
      'Codex. Muted',
      'Connected on its own. Not listening',
      'Connected on its own. Listening',
      'Guest from another room. It reads everything written here. Not listening',
      'Guest from another room. It reads everything written here and can give the floor to your agents',
    ],
  );

  const tag = (over: Partial<Room> = {}, changes: Partial<Participant> = {}) => chipOf(room(over), agent('Ana', changes)).tag;
  assert.deepEqual(
    [tag({ turn }), tag({}, { muted: true }), tag({ queue: ['Ana'] }), tag({ queue: ['Beto', 'Ana'] }), tag({ run: run('pending') }), tag({ editor: 'Ana' }), tag({}, external), tag()],
    ['thinking', 'muted', 'next', 'queued', 'needs your permission', 'editor', 'not listening', null],
  );

  const removal = (over: Partial<Room> = {}, changes: Partial<Participant> = {}) => describeRemoval(room(over), agent('Ana', changes));
  assert.equal(removal(), 'If you add it again, it starts a new conversation.');
  assert.equal(
    removal({ turn, run: run('running'), editor: 'Ana' }),
    'Its turn ends, the command it requested is stopped, and it stops editing the repo. If you add it again, it starts a new conversation.',
  );
  assert.equal(removal({ editor: 'Ana' }, external), 'It stops editing the repo. It can join again. To stop it from writing, mute it instead.');
  assert.equal(removal({}, guest), "It can't join again with the same credential.");
});
