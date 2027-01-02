import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage } from '../src/shared/texts/index.ts';
import { STEP_TOOLS, type Participant, type Room, type RoomRules, type Run, type StepTool, type TurnStep } from '../src/shared/types.ts';
import { chipOf, describeAgent, describeCount, describeRemoval } from '../src/web/agentState.ts';
import { describeActivity, describeStatus, describeStep, heldActions } from '../src/web/statusText.ts';

const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const startedAt = '2026-12-19T11:59:44.000Z';
const silentFor = (minutes: number) => ({ waiting: false, lastContactAt: new Date(NOW - minutes * 60_000).toISOString() });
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
  assert.equal(said({ roundMessages: 1, queue: ['x9'] }), 'Sigue x9. Va 1 de 6 mensajes.', 'de quien ya no está en la sala queda su id');
  // Lo que frena la sala se dice cuando el turno termina.
  assert.equal(said({ status: 'limit', roundMessages: 6, queue: ['Beto'] }), 'Van 6 de 6 mensajes.');
  assert.equal(said({ status: 'stopped', roundMessages: 2 }), 'Van 2 de 6 mensajes.');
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
  assert.equal(
    describeStatus(room({ blind: { Ana: 'failed', Beto: 'failed', Caro: 'answered' } })),
    'Ronda a ciegas: falta la respuesta de Ana y Beto. Reintentá el turno, o escribí algo para cerrarla.',
  );
  assert.equal(describeStatus(room({ blind: { Ana: 'answered', Beto: 'pending' } })), 'Ronda a ciegas. Ya respondió Ana.');
  assert.equal(describeStatus(room({ blind: { Ana: 'answered', Beto: 'answered' } })), 'Ronda a ciegas. Ya respondieron Ana y Beto.');
  assert.equal(describeStatus(room({ blind: { Ana: 'failed', Beto: 'pending' } })), 'Ronda a ciegas.', 'mientras falte el turno de alguien, la ronda sigue abierta');
});

test('la línea de estado ofrece lo que destraba la sala sin escribir', () => {
  const offered = (over: Partial<Room>) => heldActions(room(over));
  assert.deepEqual(offered({}), []);
  assert.deepEqual(offered({ status: 'stopped' }), []);
  assert.deepEqual(offered({ status: 'stopped', queue: ['Beto'] }), []);
  assert.deepEqual(offered({ roundMessages: 3, queue: ['Beto'] }), []);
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
  assert.deepEqual(offered({ status: 'limit', roundMessages: 6, queue: ['Beto'], rules: { ...rules, unlimited: true } }), []);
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

const STEPS: Record<StepTool, [target: string | null, es: string | null, en: string | null][]> = {
  send: [[null, 'publicó su respuesta', 'posted its answer']],
  pass: [[null, 'pasó', 'passed its turn']],
  mesa_propose: [[null, 'propuso un texto para la mesa', 'proposed a message for the table']],
  ask_done: [[null, 'cerró un pedido', 'closed a request']],
  read: [[null, 'releyó la charla', 'reread the conversation']],
  attachment_get: [[null, 'miró una imagen', 'looked at an image']],
  doc_read: [[null, 'leyó el documento', 'read the document'], ['Plan', 'leyó del documento la sección [Plan]', 'read the [Plan] section of the document']],
  doc_patch: [[null, 'editó el documento', 'edited the document'], ['Plan', 'editó en el documento la sección [Plan]', 'edited the [Plan] section of the document']],
  repo_list: [[null, 'listó los archivos del repo', 'listed the repo files'], ['src', 'listó [src]', 'listed [src]']],
  repo_search: [['ttl', 'buscó en el repo [«ttl»]', 'searched the repo for [“ttl”]']],
  repo_read: [['src/cache.ts', 'leyó [src/cache.ts]', 'read [src/cache.ts]'], [null, null, null]],
  repo_changes: [[null, 'revisó los cambios pendientes', 'reviewed the pending changes'], ['src/cache.ts', 'revisó los cambios de [src/cache.ts]', 'reviewed the changes to [src/cache.ts]']],
  repo_run_result: [[null, 'leyó el resultado de un comando', 'read the result of a command']],
  repo_run: [[null, 'pidió correr un comando', 'asked to run a command']],
  repo_commit: [[null, 'propuso un commit', 'proposed a commit']],
  repo_ready: [[null, 'avisó si los cambios están listos', 'said whether the changes are ready']],
  repo_edit: [['src/cache.ts', 'editó [src/cache.ts]', 'edited [src/cache.ts]'], [null, null, null]],
  repo_create: [['src/cache.ts', 'creó [src/cache.ts]', 'created [src/cache.ts]'], [null, null, null]],
  repo_delete: [['src/cache.ts', 'borró [src/cache.ts]', 'deleted [src/cache.ts]'], [null, null, null]],
};

test('del último paso del agente dice qué hizo y sobre qué, con cada herramienta y en los dos idiomas', (t) => {
  t.after(() => setLanguage('es'));
  for (const [language, column] of [['es', 1], ['en', 2]] as const) {
    setLanguage(language);
    for (const tool of STEP_TOOLS) {
      for (const row of STEPS[tool]) assert.equal(stepSaid({ tool, target: row[0] }), row[column], `${tool} en ${language}`);
    }
    assert.equal(stepSaid({ tool: 'otra' as never, target: null }), null, language);
  }
});

test('lo que nombra un paso entra hasta los 60 caracteres, y más largo se corta', () => {
  assert.equal(stepSaid({ tool: 'repo_read', target: 'a'.repeat(60) }), `leyó [${'a'.repeat(60)}]`);
  assert.equal(stepSaid({ tool: 'repo_read', target: 'a'.repeat(61) }), `leyó [${'a'.repeat(59)}…]`);
});

test('el botón que lleva al final dice solo lo que está en marcha', () => {
  assert.equal(describeActivity(room({ turn })), 'Ana está pensando');
  assert.equal(describeActivity(room({ run: run('running') })), 'Corriendo un comando');
  assert.equal(describeActivity(room({ turn, run: run('running') })), 'Ana está pensando');
  assert.equal(describeActivity(room({ turn: { ...turn, agentId: 'x9' }, run: run('running') })), 'Corriendo un comando');
  assert.equal(describeActivity(room({ turn: { ...turn, agentId: 'x9' } })), null);
  for (const quiet of [room(), room({ paused: true }), room({ status: 'limit' }), room({ status: 'stopped' }), room({ run: run('pending') })]) {
    assert.equal(describeActivity(quiet), null);
  }
});

test('la línea de estado y el botón que lleva al final dicen lo mismo en inglés', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const said = (over: Partial<Room> = {}) => describeStatus(room({ status: 'running', turn, ...over }));
  assert.deepEqual(
    [
      said({ roundMessages: 1 }),
      said({ roundMessages: 3, queue: ['Beto'] }),
      said({ roundMessages: 3, queue: ['Beto', 'Caro'] }),
      said({ roundMessages: 3, queue: ['Beto', 'Caro', 'Ana'] }),
      said({ roundMessages: 1, rules: { ...rules, unlimited: true } }),
      said({ roundMessages: 40, rules: { ...rules, unlimited: true } }),
      said({ paused: true, roundMessages: 2 }),
      said({ blind: { Ana: 'thinking', Beto: 'pending' }, queue: ['Beto'] }),
    ],
    [
      'Messages so far: 1 of 6.',
      'Beto is next. Messages so far: 3 of 6.',
      'Beto and Caro are next. Messages so far: 3 of 6.',
      'Beto, Caro, and Ana are next. Messages so far: 3 of 6.',
      '1 message so far, no cap.',
      '40 messages so far, no cap.',
      'The pause starts when this turn ends. Messages so far: 2 of 6.',
      'Blind round. Beto is next.',
    ],
  );
  assert.deepEqual(
    [
      describeStatus(room({ paused: true, roundMessages: 2 })),
      describeStatus(room({ status: 'stopped' })),
      describeStatus(room({ status: 'limit', roundMessages: 6, queue: ['Beto'] })),
      describeStatus(room({ status: 'limit', roundMessages: 1, rules: { ...rules, maxAgentMessagesPerRound: 1 }, queue: ['Beto', 'Caro'] })),
      describeStatus(room({ paused: true, status: 'limit', queue: ['Beto'] })),
      describeStatus(room({ paused: true, status: 'stopped' })),
      describeStatus(room({ blind: { Ana: 'answered', Beto: 'failed' } })),
      describeStatus(room({ blind: { Ana: 'failed', Beto: 'failed', Caro: 'answered' } })),
      describeStatus(room({ blind: { Ana: 'failed', Beto: 'failed', Caro: 'failed' } })),
      describeStatus(room({ status: 'limit', roundMessages: 6 })),
      describeStatus(room()),
    ],
    [
      'Paused. You can keep writing: the agents will answer when you resume the room.',
      'Write a message so the agents can keep going.',
      'The round is full. Messages: 6 of 6. Beto is next. Writing a message starts a new round.',
      'The round is full. Messages: 1 of 1. Beto and Caro are next. Writing a message starts a new round.',
      'Paused, with the round full. For the agents to keep going, resume the room and then write a message, or raise or remove the cap.',
      'Paused. For the agents to keep going, resume the room and then write a message.',
      'Blind round: no answer from Beto. Retry a failed turn, or write a message to close the round.',
      'Blind round: no answer from Ana and Beto. Retry a failed turn, or write a message to close the round.',
      'Blind round: no answer from Ana, Beto, and Caro. Retry a failed turn, or write a message to close the round.',
      'Write a message so the agents can keep going.',
      null,
    ],
  );
  assert.equal(describeActivity(room({ turn })), 'Ana is thinking');
  assert.equal(describeActivity(room({ run: run('running') })), 'Running a command');
  assert.equal(describeActivity(room({ turn, run: run('running') })), 'Ana is thinking');
  assert.equal(describeActivity(room()), null);
});

test('de cada agente de la app dice qué hace ahora', () => {
  const said = (over: Partial<Room> = {}, changes: Partial<Participant> = {}) => describeAgent(room(over), agent('Ana', changes), NOW);
  assert.equal(said(), 'Codex. Se inicia cuando lo mencionan');
  assert.equal(said({ rules: { ...rules, responders: 'all' } }), 'Codex. Se inicia cuando le toca');
  assert.equal(said({ turn }), 'Codex. Pensando');
  assert.equal(said({ queue: ['Ana', 'Beto'] }), 'Codex. Primero en la cola');
  assert.equal(said({ queue: ['Beto', 'Ana'] }), 'Codex. En cola');
  assert.equal(said({ run: run('pending'), editor: 'Ana' }), 'Codex. Edita el repo. Espera tu permiso');
  assert.equal(said({ run: run('running') }), 'Codex. Se inicia cuando lo mencionan');
  assert.equal(describeAgent(room({ run: run('pending') }), agent('Beto'), NOW), 'Codex. Se inicia cuando lo mencionan');
  assert.equal(said({ queue: ['Ana'] }, { muted: true }), 'Codex. En silencio');
});

test('en la cabecera cada agente lleva una sola palabra de estado', () => {
  const chip = (over: Partial<Room> = {}, changes: Partial<Participant> = {}) => chipOf(room(over), agent('Ana', changes), NOW);
  assert.deepEqual(chip(), { tag: null, dot: 'on' });
  assert.deepEqual(chip({ editor: 'Ana' }), { tag: 'edita', dot: 'on' });
  assert.deepEqual(chip({ editor: 'Ana', run: run('pending') }), { tag: 'espera tu permiso', dot: 'on' });
  assert.deepEqual(chipOf(room({ run: run('pending') }), agent('Beto'), NOW), { tag: null, dot: 'on' });
  assert.deepEqual(chip({ editor: 'Ana', queue: ['Ana', 'Beto'] }), { tag: 'sigue', dot: 'on' });
  assert.deepEqual(chip({ queue: ['Beto', 'Ana'] }), { tag: 'en cola', dot: 'on' });
  assert.deepEqual(chip({ queue: ['Ana'] }, { muted: true }), { tag: 'en silencio', dot: 'away' });
  assert.deepEqual(chip({ turn, editor: 'Ana', queue: ['Beto'] }, { muted: true }), { tag: 'pensando', dot: 'thinking' });
  const external = (presence: Participant['presence']) => chip({}, { adapter: 'external', ...(presence && { presence }) });
  assert.deepEqual(external({ waiting: true, lastContactAt: null }), { tag: null, dot: 'on' });
  assert.deepEqual(external(silentFor(14)), { tag: null, dot: 'away' });
  assert.deepEqual(external(silentFor(15)), { tag: 'sin actividad', dot: 'away' });
  assert.deepEqual(external({ waiting: false, lastContactAt: null }), { tag: 'sin actividad', dot: 'away' });
  assert.deepEqual(chip({ archived: true }, { adapter: 'external', presence: silentFor(15) }), { tag: null, dot: 'away' });
  assert.deepEqual(chip({ editor: 'Ana' }, { adapter: 'external', presence: silentFor(14) }), { tag: 'edita', dot: 'away' });
  assert.deepEqual(chip({ editor: 'Ana' }, { adapter: 'external', presence: silentFor(15) }), { tag: 'sin actividad', dot: 'away' });
});

test('con más de tres agentes la cabecera nombra al que falta, o dice cuántos faltan', (t) => {
  t.after(() => setLanguage('es'));
  const external = (name: string, over: Partial<Participant> = {}) => agent(name, { adapter: 'external', presence: silentFor(180), ...over });
  const listening = external('Eva', { presence: { waiting: true, lastContactAt: null } });
  const said = (agents: Participant[], over: Partial<Room> = {}) => describeCount(room(over), agents, NOW);
  const here = [agent('Ana'), agent('Beto'), listening];
  const everyone = [
    ...here,
    external('Muda', { muted: true }),
    external('Mesa', { guest: true, convenes: true }),
    external('Dora', { presence: silentFor(14) }),
  ];
  const sinceOpening = external('Fer', { presence: { waiting: false, lastContactAt: null } });

  assert.equal(said(everyone), '6 agentes: Ana, Beto, Eva, Muda, Mesa y Dora');
  assert.equal(said([...here, external('Dora')]), '4 agentes · Dora, sin actividad hace 3 h');
  assert.equal(said([...here, external('Dora', { guest: true })]), '4 agentes · Dora, sin actividad hace 3 h');
  assert.equal(said([...here, sinceOpening]), '4 agentes · Fer, sin actividad');
  assert.equal(said([...here, external('Dora'), sinceOpening]), '5 agentes · 2 sin actividad');
  assert.equal(said([...here, external('Dora')], { archived: true }), '4 agentes: Ana, Beto, Eva y Dora');

  setLanguage('en');
  assert.equal(said([...here, external('Dora')]), '4 agents · Dora, inactive for 3 h');
  assert.equal(said([...here, sinceOpening]), '4 agents · Fer, inactive');
  assert.equal(said([...here, external('Dora'), sinceOpening]), '5 agents · 2 inactive');
});

test('la mesa no figura como alguien que dejó de escuchar', () => {
  const mesa = agent('Mesa', { adapter: 'external', guest: true, convenes: true, presence: { waiting: false, lastContactAt: null } });
  assert.deepEqual(chipOf(room(), mesa, NOW), { tag: null, dot: 'on' });
  assert.deepEqual(chipOf(room(), { ...mesa, muted: true }, NOW), { tag: 'en silencio', dot: 'away' });
  assert.equal(describeAgent(room(), mesa, NOW), 'Invitado de otra sala. Lee todo lo que se escribe acá y puede darles la palabra a tus agentes');
  const { convenes: _, ...guest } = mesa;
  assert.deepEqual(chipOf(room(), guest, NOW), { tag: 'sin actividad', dot: 'away' });
  assert.equal(describeAgent(room(), guest, NOW), 'Invitado de otra sala. Lee todo lo que se escribe acá. Sin actividad desde que se abrió Salas');
});

test('no repite el programa si ya está en el nombre', () => {
  assert.equal(describeAgent(room(), agent('Codex'), NOW), 'Se inicia cuando lo mencionan');
  assert.equal(describeAgent(room(), agent('codex-2'), NOW), 'Se inicia cuando lo mencionan');
  assert.equal(describeAgent(room(), agent('Claude', { adapter: 'claude-code' }), NOW), 'Se inicia cuando lo mencionan');
  assert.equal(describeAgent(room(), agent('Claude'), NOW), 'Codex. Se inicia cuando lo mencionan');
});

test('de uno conectado por su cuenta dice si está escuchando', () => {
  const said = (changes: Partial<Participant>, over: Partial<Room> = {}) => describeAgent(room(over), agent('Ana', { adapter: 'external', ...changes }), NOW);
  assert.equal(said({ presence: { waiting: true, lastContactAt: startedAt } }), 'Conectado por su cuenta. Escuchando');
  assert.equal(said({ presence: silentFor(2) }), 'Conectado por su cuenta. Activo hace 2 min');
  assert.equal(said({ presence: silentFor(20) }), 'Conectado por su cuenta. Sin actividad en Salas hace 20 min');
  assert.equal(said({ presence: { waiting: false, lastContactAt: null } }), 'Conectado por su cuenta. Sin actividad desde que se abrió Salas');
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
  const external = { adapter: 'external', presence: silentFor(20) };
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
      'Codex. Starts when mentioned',
      'Codex. Starts on its turn',
      'Codex. Thinking',
      'Codex. First in the queue',
      'Codex. In the queue',
      'Codex. Edits the repo. Waiting for your permission',
      'Codex. Muted',
      'Connected on its own. No activity in Salas for 20 min',
      'Connected on its own. Listening',
      'Guest from another room. It reads everything written here. No activity in Salas for 20 min',
      'Guest from another room. It reads everything written here and can give the floor to your agents',
    ],
  );

  const tag = (over: Partial<Room> = {}, changes: Partial<Participant> = {}) => chipOf(room(over), agent('Ana', changes), NOW).tag;
  assert.deepEqual(
    [tag({ turn }), tag({}, { muted: true }), tag({ queue: ['Ana'] }), tag({ queue: ['Beto', 'Ana'] }), tag({ run: run('pending') }), tag({ editor: 'Ana' }), tag({}, external), tag()],
    ['thinking', 'muted', 'next', 'queued', 'needs your permission', 'editor', 'inactive', null],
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
