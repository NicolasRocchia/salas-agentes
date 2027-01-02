import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act } from 'react';
import type { Room } from '../../src/shared/types.ts';
import { following, settled, typeInto } from './mount.ts';
import {
  AGENTS,
  ANA,
  BETO,
  CARO,
  EVERYONE,
  GUEST,
  HUMAN,
  LOCKED,
  MESA,
  ON,
  OTHER,
  REPO,
  ROOMS,
  RULES,
  alertsBlock,
  answer,
  askOf,
  broken,
  coded,
  dialogOf,
  es,
  held,
  level,
  mesaBlock,
  pick,
  press,
  repoBlock,
  room,
  rulesBlock,
  said,
  sent,
  silent,
  stage,
  type Answer,
  type Code,
  type Lines,
  type Said,
  type Shown,
} from './settings-stage.ts';

type Told = (P: Said) => string;

const by = (code: Code): Told => (P) => P.told[code];
const READERS: [string, string][] = [['Beto', ON], ['Caro', '']];
const WITH_REPO = { repo: REPO, agents: AGENTS, readers: READERS };
const linked = (over: Partial<Shown> = {}) => room({ participants: [...EVERYONE, MESA], ...over });

const STATES: [name: string, shown: Room, alerts: Answer, tree: (P: Said) => Lines][] = [
  ['sin repo', room(), level('needed'), (P) => dialogOf(P, repoBlock(P), rulesBlock(P), alertsBlock(P))],
  [
    'con repo, un editor conectado por su cuenta, un turno en curso, cambios pendientes, una mesa y sin tope',
    linked({ repo: REPO, editor: 'beto', turn: { id: 't1' }, pendingChanges: 2, spokesperson: 'ana', rules: { ...RULES, unlimited: true, metasalaLiftsLimit: true } }),
    level('all'),
    (P) =>
      dialogOf(
        P,
        repoBlock(P, { repo: REPO, turn: true, agents: AGENTS, edits: true, own: 'Beto', readers: [['Beto', LOCKED], ['Caro', '']], pending: true }),
        rulesBlock(P, { unlimited: true }),
        mesaBlock(P, { lifts: true, unlimited: true }),
        alertsBlock(P),
      ),
  ],
  [
    'con repo y un editor que lanza la app, sin avisos',
    room({ repo: REPO, editor: 'ana', participants: [HUMAN, ANA, GUEST] }),
    level(null),
    (P) => dialogOf(P, repoBlock(P, { repo: REPO, agents: [['ana', 'Ana']], edits: true }), rulesBlock(P)),
  ],
];

for (const [name, first, alerts, tree] of STATES) {
  test(`los ajustes de la sala se leen en el idioma de la pantalla: ${name}`, async (t) => {
    const speak = following(t);
    const { shown, parts, net, closed, one } = await stage(t, first, alerts);
    await said(speak, shown, tree, parts);
    net.asked();
    assert.deepEqual(closed, []);
    await press(one('.dialog-head button'));
    assert.deepEqual(closed, ['close']);
  });
}

const BRACES = { id: 'llaves', name: '{names}', adapter: 'codex' };
const ASKS: [name: string, over: Partial<Shown>, lines: (P: Said) => Lines][] = [
  ['un agente presente', { participants: [HUMAN, ANA] }, (P) => [`p "${P.ask.will.one}"`]],
  ['dos presentes y uno ausente', { absentReaders: ['Dani'] }, (P) => [`p "${P.ask.will.two}"`, `p.muted "${P.ask.too.one}"`]],
  ['uno presente y dos ausentes', { participants: [HUMAN, ANA, CARO], absentReaders: ['Dani', 'Eli'] }, (P) => [`p "${P.ask.will.one}"`, `p.muted "${P.ask.too.two}"`]],
  ['tres presentes', { participants: [HUMAN, ANA, BETO, BRACES] }, (P) => [`p "${P.ask.will.three}"`]],
  ['un ausente y nadie presente', { participants: [HUMAN, CARO, GUEST], absentReaders: ['Dani'] }, (P) => [`p.muted "${P.ask.back.one}"`]],
  ['tres ausentes y nadie presente', { participants: [HUMAN], absentReaders: ['Dani', 'Eli', '{count}'] }, (P) => [`p.muted "${P.ask.back.three}"`]],
];

for (const [name, over, lines] of ASKS) {
  test(`antes de asociar una carpeta, la confirmación dice quién la va a leer: ${name}`, async (t) => {
    const speak = following(t);
    const { block, parts, net, one } = await stage(t, room(over));
    await typeInto(one<HTMLInputElement>('#repo-path'), OTHER);
    await press(one('form.repo-form button'));
    await said(speak, () => block('repo'), (P) => repoBlock(P, { typed: OTHER, ask: askOf(P, OTHER, 'otro', lines(P)) }), parts);
    net.asked();
  });
}

test('la confirmación nombra la carpeta tal como se escribió, también con llaves y signos', async (t) => {
  const speak = following(t);
  const { block, parts, net, one } = await stage(t, room());
  const lines = (P: Said) => [`p "${P.ask.will.two}"`];
  for (const [path, folder] of [['C:\\Salas\\{folder} & <b>', '{folder} & <b>'], ['C:/Salas/otro/', 'otro'], ['otro', 'otro']] as const) {
    await typeInto(one<HTMLInputElement>('#repo-path'), path);
    await press(one('form.repo-form button'));
    await said(speak, () => block('repo'), (P) => repoBlock(P, { typed: path, ask: askOf(P, path, folder, lines(P)) }), parts);
    await press(one('dialog dialog button.secondary'));
  }
  net.asked();
});

test('asociar una carpeta no manda nada hasta que se confirma, y lo que falla se lee donde quedó la persona', async (t) => {
  const speak = following(t);
  const { net, block, parts, one, has, closed, arrive } = await stage(t, room());
  const field = () => one<HTMLInputElement>('#repo-path');
  const associate = () => one('form.repo-form button');
  const use = () => one('dialog dialog button.primary');
  const cancel = () => one('dialog dialog button.secondary');
  const typed = `  ${OTHER} `;
  const ask = (P: Said, more?: { told?: string; busy?: boolean }) => askOf(P, OTHER, 'otro', [`p "${P.ask.will.two}"`], more);

  await typeInto(field(), '   ');
  assert.deepEqual(block('repo'), repoBlock(es, { typed: '   ' }));

  await typeInto(field(), typed);
  associate().focus();
  await press(associate());
  assert.equal(document.activeElement, cancel());
  await said(speak, () => block('repo'), (P) => repoBlock(P, { typed, ask: ask(P) }), () => [document.activeElement, ...parts()]);
  await press(cancel());
  assert.deepEqual(block('repo'), repoBlock(es, { typed }));
  assert.equal(document.activeElement, associate());
  net.asked();

  await press(associate());
  net.next.push(coded(400, 'repo_folder_not_git'));
  await press(use());
  net.asked(sent.repo(OTHER));
  await said(speak, () => block('repo'), (P) => repoBlock(P, { typed, ask: ask(P, { told: P.told.repo_folder_not_git }) }), parts);

  await act(async () => one<HTMLDialogElement>('dialog dialog').close());
  await said(speak, () => block('repo'), (P) => repoBlock(P, { typed, told: P.told.repo_folder_not_git }), parts);
  assert.equal(document.activeElement, associate());

  await press(associate());
  assert.deepEqual(block('repo'), repoBlock(es, { typed, ask: ask(es, { told: es.told.repo_folder_not_git }) }));
  net.asked();

  const slow = held();
  net.next.push(slow.answer);
  await press(use());
  await press(cancel());
  net.asked(sent.repo(OTHER));
  assert.deepEqual(block('repo'), repoBlock(es, { typed, busy: true }));
  await slow.release(coded(409, 'changes_pending'));
  await said(speak, () => block('repo'), (P) => repoBlock(P, { typed, told: P.told.changes_pending }), parts);

  await press(associate());
  const pending = held();
  net.next.push(pending.answer);
  await press(use());
  await said(speak, () => block('repo'), (P) => repoBlock(P, { typed, busy: true, ask: ask(P, { busy: true }) }), parts);
  await press(use());
  net.asked(sent.repo(OTHER));
  await pending.release(answer(room({ repo: OTHER })));
  assert.deepEqual(block('repo'), repoBlock(es));
  assert.equal(has('dialog dialog'), false);
  assert.deepEqual(closed, []);

  await arrive(room({ repo: OTHER }));
  await said(speak, () => block('repo'), (P) => repoBlock(P, { ...WITH_REPO, repo: OTHER }), parts);
  net.asked();
});

test('si mientras se confirma llega un repo con editor, la confirmación avisa que deja de editar', async (t) => {
  const speak = following(t);
  const { net, block, parts, one, arrive } = await stage(t, room());
  await typeInto(one<HTMLInputElement>('#repo-path'), OTHER);
  await press(one('form.repo-form button'));
  await arrive(room({ repo: REPO, editor: 'beto' }));
  const lines = (P: Said) => [`p "${P.ask.will.two}"`, `p.muted "${P.ask.stopsEditing('Beto')}"`];
  await said(
    speak,
    () => block('repo'),
    (P) => repoBlock(P, { repo: REPO, agents: AGENTS, edits: true, own: 'Beto', readers: [['Beto', LOCKED], ['Caro', '']], ask: askOf(P, OTHER, 'otro', lines(P)) }),
    parts,
  );
  net.asked();
});

test('si nadie va a leer la carpeta, se asocia sin preguntar', async (t) => {
  const speak = following(t);
  const { net, block, parts, one, has } = await stage(t, room({ participants: [HUMAN, CARO, GUEST] }));
  const typed = ` "${OTHER}"  `;
  const refusals: [Code, Answer][] = [
    ['repo_path_not_absolute', coded(400, 'repo_path_not_absolute')],
    ['repo_folder_not_found', coded(400, 'repo_folder_not_found')],
    ['repo_folder_not_trusted', coded(400, 'repo_folder_not_trusted')],
    ['repo_folder_not_git', coded(400, 'repo_folder_not_git')],
    ['git_missing', coded(409, 'git_missing')],
    ['changes_pending', coded(409, 'changes_pending')],
    ['blind_round_running', coded(409, 'blind_round_running')],
  ];
  await typeInto(one<HTMLInputElement>('#repo-path'), typed);
  for (const [code, reply] of refusals) {
    net.next.push(reply);
    await press(one('form.repo-form button'));
    net.asked(sent.repo(`"${OTHER}"`));
    assert.equal(has('dialog dialog'), false);
    await said(speak, () => block('repo'), (P) => repoBlock(P, { typed, told: P.told[code] }), parts);
  }
  net.next.push(answer(room()));
  await press(one('form.repo-form button'));
  net.asked(sent.repo(`"${OTHER}"`));
  assert.deepEqual(block('repo'), repoBlock(es));
});

test('cada rechazo de los ajustes se lee en su bloque, en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const { net, shown, block, parts, one, all } = await stage(t, linked({ repo: REPO }), level('needed'));
  const SCHEMA = 'body/agentId must be string,null';
  const refused = async (attempt: () => Promise<void>, asked: string, replies: [Told, Answer][], read: () => Lines, tree: (P: Said, told: string) => Lines) => {
    for (const [told, reply] of replies) {
      net.next.push(reply);
      await attempt();
      net.asked(asked);
      await said(speak, read, (P) => tree(P, told(P)), parts);
    }
  };
  const inRepo = (P: Said, told: string) => repoBlock(P, { ...WITH_REPO, told });
  const repo = () => block('repo');

  await refused(
    () => pick(one('#repo-editor'), 'ana'),
    sent.editor('ana'),
    [
      [by('editor_not_agent'), coded(400, 'editor_not_agent')],
      [by('repo_not_set'), coded(409, 'repo_not_set')],
      [by('editor_is_guest'), coded(400, 'editor_is_guest')],
      [by('blind_round_running'), coded(409, 'blind_round_running')],
      [by('internal'), coded(500, 'internal')],
      [by('status'), broken],
      [by('changeUnanswered'), silent],
      [() => SCHEMA, answer({ message: SCHEMA }, 400)],
    ],
    repo,
    inRepo,
  );
  await refused(
    () => press(all('fieldset.repo-readers input')[1]!),
    sent.reads('caro', true),
    [
      [by('agent_not_in_room'), coded(404, 'agent_not_in_room')],
      [by('reader_is_guest'), coded(400, 'reader_is_guest')],
      [by('reader_is_launched'), coded(400, 'reader_is_launched')],
      [by('repo_not_set'), coded(409, 'repo_not_set')],
      [by('reader_is_editor'), coded(409, 'reader_is_editor')],
    ],
    repo,
    inRepo,
  );
  await refused(() => press(all('fieldset.repo-readers input')[0]!), sent.reads('beto', false), [[by('internal'), coded(500, 'internal')]], repo, inRepo);
  await refused(
    () => press(one('section[aria-labelledby="repo-title"] .row button')),
    sent.repo(null),
    [
      [by('blind_round_running'), coded(409, 'blind_round_running')],
      [by('changes_pending'), coded(409, 'changes_pending')],
    ],
    repo,
    inRepo,
  );
  await refused(
    () => pick(one('#rule-responders'), 'mentioned'),
    sent.rules({ responders: 'mentioned' }),
    [[by('room_not_found'), coded(404, 'room_not_found', ROOMS)]],
    () => block('rules'),
    (P, told) => rulesBlock(P, { told }),
  );
  await refused(
    () => pick(one('#mesa-spokesperson'), 'ana'),
    sent.spokesperson('ana'),
    [
      [by('spokesperson_not_agent'), coded(400, 'spokesperson_not_agent')],
      [by('not_in_metasala'), coded(409, 'not_in_metasala')],
      [by('window_only'), coded(403, 'window_only')],
    ],
    () => block('mesa-rules'),
    (P, told) => mesaBlock(P, { told }),
  );
  await refused(
    () => press(one('[aria-describedby="rule-metasala-help"]')),
    sent.rules({ metasalaLiftsLimit: true }),
    [[by('room_not_found'), coded(404, 'room_not_found', ROOMS)]],
    () => block('mesa-rules'),
    (P, told) => mesaBlock(P, { told }),
  );
  await refused(
    () => pick(one('#alert-level'), 'never'),
    sent.level('never'),
    [[by('alerts_app_only'), coded(403, 'alerts_app_only')]],
    () => block('alerts'),
    (P, told) => alertsBlock(P, { told }),
  );

  const others = (P: Said) => [rulesBlock(P, { told: P.told.room_not_found }), mesaBlock(P, { told: P.told.room_not_found }), alertsBlock(P, { told: P.told.alerts_app_only })];
  await said(speak, shown, (P) => dialogOf(P, inRepo(P, P.told.changes_pending), ...others(P)), parts);
  net.next.push(answer(room()));
  await pick(one('#repo-editor'), 'ana');
  net.asked(sent.editor('ana'));
  await said(speak, shown, (P) => dialogOf(P, repoBlock(P, WITH_REPO), ...others(P)), parts);
});

test('lo que está en curso deshabilita solo su bloque', async (t) => {
  const speak = following(t);
  const { net, shown, parts, one } = await stage(t, linked({ repo: REPO }), level('needed'));
  const [editor, rules, spokesperson, alerts] = [held(), held(), held(), held()];
  net.next.push(editor.answer, rules.answer, spokesperson.answer, alerts.answer);

  await pick(one('#repo-editor'), 'ana');
  await said(speak, shown, (P) => dialogOf(P, repoBlock(P, { ...WITH_REPO, busy: true }), rulesBlock(P), mesaBlock(P), alertsBlock(P)), parts);
  await pick(one('#rule-responders'), 'mentioned');
  await pick(one('#mesa-spokesperson'), 'ana');
  await pick(one('#alert-level'), 'never');
  net.asked(sent.editor('ana'), sent.rules({ responders: 'mentioned' }), sent.spokesperson('ana'), sent.level('never'));
  await said(
    speak,
    shown,
    (P) => dialogOf(P, repoBlock(P, { ...WITH_REPO, busy: true }), rulesBlock(P, { busy: true }), mesaBlock(P, { busy: true }), alertsBlock(P, { busy: true })),
    parts,
  );

  await rules.release(coded(404, 'room_not_found', ROOMS));
  await said(
    speak,
    shown,
    (P) => dialogOf(P, repoBlock(P, { ...WITH_REPO, busy: true }), rulesBlock(P, { told: P.told.room_not_found }), mesaBlock(P, { busy: true }), alertsBlock(P, { busy: true })),
    parts,
  );
  await editor.release(coded(409, 'blind_round_running'));
  await spokesperson.release(answer(room()));
  await alerts.release(level('never'));
  await said(
    speak,
    shown,
    (P) => dialogOf(P, repoBlock(P, { ...WITH_REPO, told: P.told.blind_round_running }), rulesBlock(P, { told: P.told.room_not_found }), mesaBlock(P), alertsBlock(P)),
    parts,
  );
  assert.equal(one<HTMLSelectElement>('#alert-level').value, 'never');
  net.asked();
});

test('con cambios pendientes y un pedido en curso, el repo sigue sin poder quitarse', async (t) => {
  const speak = following(t);
  const { net, block, parts, one } = await stage(t, room({ repo: REPO, pendingChanges: 1 }));
  const editor = held();
  net.next.push(editor.answer);
  await pick(one('#repo-editor'), 'ana');
  net.asked(sent.editor('ana'));
  await said(speak, () => block('repo'), (P) => repoBlock(P, { ...WITH_REPO, pending: true, busy: true }), parts);
  await editor.release(answer(room()));
  assert.deepEqual(block('repo'), repoBlock(es, { ...WITH_REPO, pending: true }));
});

test('lo que se elige en el repo se manda de a un cambio, y los controles muestran lo que dice la sala', async (t) => {
  const { net, one, all, arrive } = await stage(t, room({ repo: REPO }));
  const editor = () => one<HTMLSelectElement>('#repo-editor');
  const readers = () => all<HTMLInputElement>('fieldset.repo-readers input').map(({ checked, disabled }) => [checked, disabled]);
  assert.deepEqual([editor().value, readers()], ['', [[true, false], [false, false]]]);

  await pick(editor(), 'caro');
  net.asked(sent.editor('caro'));
  assert.equal(editor().value, '');
  await arrive(room({ repo: REPO, editor: 'caro', participants: [HUMAN, ANA, BETO, { ...CARO, readsRepo: true }, GUEST] }));
  assert.deepEqual([editor().value, readers()], ['caro', [[true, false], [true, true]]]);

  await pick(editor(), '');
  net.asked(sent.editor(null));
  await press(all('fieldset.repo-readers input')[0]!);
  net.asked(sent.reads('beto', false));
  await arrive(room({ repo: REPO, participants: [HUMAN, ANA, { ...BETO, readsRepo: false, repoAllowed: false }, CARO, GUEST] }));
  assert.deepEqual([editor().value, readers()], ['', [[false, false], [false, false]]]);
  await press(all('fieldset.repo-readers input')[1]!);
  net.asked(sent.reads('caro', true));

  await press(one('section[aria-labelledby="repo-title"] .row button'));
  net.asked(sent.repo(null));
});

test('las reglas mandan cada cambio, y el tope solo cuando es un número válido y distinto del que hay', async (t) => {
  const speak = following(t);
  const { net, block, parts, one, arrive } = await stage(t, room());
  const responders = () => one<HTMLSelectElement>('#rule-responders');
  const limit = () => one<HTMLInputElement>('#rule-limit');
  const unlimited = () => one<HTMLInputElement>('[aria-describedby="rule-unlimited-help"]');
  const leave = async () => {
    await act(async () => {
      limit().focus();
      limit().blur();
    });
    await settled();
  };
  const enter = async () => {
    await act(async () => void limit().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await settled();
  };
  assert.deepEqual([responders().value, limit().value, unlimited().checked], ['all', '6', false]);

  await pick(responders(), 'mentioned');
  net.asked(sent.rules({ responders: 'mentioned' }));
  assert.equal(responders().value, 'all');
  await arrive(room({ rules: { ...RULES, responders: 'mentioned' } }));
  assert.equal(responders().value, 'mentioned');

  const notice = () => document.querySelector('#rule-limit-error')?.textContent ?? null;
  for (const invalid of ['0', '31', '2.5', '-1']) {
    await typeInto(limit(), invalid);
    await said(
      speak,
      () => [limit().value, limit().getAttribute('aria-invalid'), limit().getAttribute('aria-describedby'), notice()],
      (P) => [invalid, 'true', 'rule-limit-error', P.rules.limitInvalid(6)],
      () => [limit()],
    );
    await enter();
    await leave();
    assert.deepEqual([limit().value, notice()], [invalid, es.rules.limitInvalid(6)], 'al salir sigue lo que se escribió, con su aviso');
  }
  await typeInto(limit(), '');
  assert.equal(notice(), null, 'vacío mientras se escribe no es un error');
  await leave();
  assert.equal(limit().value, '6');
  for (const same of ['6', '06']) {
    await typeInto(limit(), same);
    await enter();
    await leave();
    assert.equal(limit().value, same);
  }
  net.asked();
  for (const edge of [1, 30]) {
    await typeInto(limit(), String(edge));
    await leave();
    net.asked(sent.rules({ maxAgentMessagesPerRound: edge }));
  }

  await typeInto(limit(), '12');
  await act(async () => limit().focus());
  await said(speak, () => [limit().value, ...block('rules')], (P) => ['12', ...rulesBlock(P, { limit: '12' })], () => [limit(), ...parts()]);
  assert.equal(document.activeElement, limit());
  await leave();
  net.asked(sent.rules({ maxAgentMessagesPerRound: 12 }));

  const halfTyped = limit();
  await typeInto(halfTyped, '20');
  await arrive(room({ rules: { ...RULES, responders: 'mentioned', maxAgentMessagesPerRound: 12 } }));
  assert.notEqual(limit(), halfTyped, 'con otro tope en la sala, el campo se arma de nuevo');
  assert.equal(limit().value, '12');

  await typeInto(limit(), '9');
  net.next.push(coded(404, 'room_not_found', ROOMS));
  await enter();
  net.asked(sent.rules({ maxAgentMessagesPerRound: 9 }));
  await said(speak, () => [limit().value, ...block('rules')], (P) => ['9', ...rulesBlock(P, { limit: '9', told: P.told.room_not_found })], parts);

  await press(unlimited());
  net.asked(sent.rules({ unlimited: true }));
  assert.equal(unlimited().checked, false);
  await typeInto(limit(), '99');
  await arrive(room({ rules: { ...RULES, maxAgentMessagesPerRound: 12, unlimited: true } }));
  assert.deepEqual([unlimited().checked, limit().disabled, limit().value, notice()], [true, true, '12', null]);
  await press(unlimited());
  net.asked(sent.rules({ unlimited: false }));
});

test('en una sala unida a una mesa se elige el vocero y si la mesa abre lugar en la ronda', async (t) => {
  const { net, one, has, arrive } = await stage(t, room());
  assert.equal(has('#mesa-spokesperson'), false);
  await arrive(linked());
  const spokesperson = () => one<HTMLSelectElement>('#mesa-spokesperson');
  const lifts = () => one<HTMLInputElement>('[aria-describedby="rule-metasala-help"]');
  assert.deepEqual([spokesperson().value, lifts().checked, lifts().disabled], ['', false, false]);

  await pick(spokesperson(), 'beto');
  net.asked(sent.spokesperson('beto'));
  assert.equal(spokesperson().value, '');
  await arrive(linked({ spokesperson: 'beto' }));
  assert.equal(spokesperson().value, 'beto');
  await pick(spokesperson(), '');
  net.asked(sent.spokesperson(null));

  await press(lifts());
  net.asked(sent.rules({ metasalaLiftsLimit: true }));
  await arrive(linked({ rules: { ...RULES, metasalaLiftsLimit: true } }));
  assert.deepEqual([lifts().checked, lifts().disabled], [true, false]);
  await press(lifts());
  net.asked(sent.rules({ metasalaLiftsLimit: false }));
  await arrive(linked({ rules: { ...RULES, metasalaLiftsLimit: true, unlimited: true } }));
  assert.deepEqual([lifts().checked, lifts().disabled], [true, true]);
});

test('los avisos de Windows aparecen cuando llega el nivel de la sala y cambian con lo que responde Salas', async (t) => {
  const speak = following(t);
  const first = held();
  const { net, block, parts, one, has } = await stage(t, room(), first.answer);
  const select = () => one<HTMLSelectElement>('#alert-level');
  assert.equal(has('#alert-level'), false);
  await speak('en');
  await speak('es');
  await first.release(level('all'));
  assert.equal(select().value, 'all');
  await said(speak, () => block('alerts'), (P) => alertsBlock(P), parts);
  net.asked();

  const change = held();
  net.next.push(change.answer);
  await pick(select(), 'never');
  net.asked(sent.level('never'));
  assert.equal(select().value, 'all');
  await said(speak, () => block('alerts'), (P) => alertsBlock(P, { busy: true }), parts);
  await change.release(level('needed'));
  assert.equal(select().value, 'needed');
  assert.deepEqual(block('alerts'), alertsBlock(es));

  net.next.push(coded(403, 'alerts_app_only'));
  await pick(select(), 'all');
  net.asked(sent.level('all'));
  assert.equal(select().value, 'needed');
  await said(speak, () => block('alerts'), (P) => alertsBlock(P, { told: P.told.alerts_app_only }), parts);
  net.asked();
});

test('los avisos de otra sala no pisan los de la que se está viendo', async (t) => {
  const late = held();
  const { net, one, arrive } = await stage(t, room(), late.answer);
  net.next.push(level('never'));
  await arrive(room({ id: 'otra' }));
  net.asked(sent.alerts('otra'));
  assert.equal(one<HTMLSelectElement>('#alert-level').value, 'never');
  await late.release(level('all'));
  assert.equal(one<HTMLSelectElement>('#alert-level').value, 'never');
});

const HIDDEN: [name: string, reply: Answer][] = [
  ['el pedido se rechaza', coded(404, 'room_not_found', ROOMS)],
  ['Salas no responde', silent],
  ['la app no los maneja', level(null)],
];

for (const [name, reply] of HIDDEN) {
  test(`los avisos de Windows no se muestran si ${name}`, async (t) => {
    const { shown, net } = await stage(t, room(), reply);
    assert.deepEqual(shown(), dialogOf(es, repoBlock(es), rulesBlock(es)));
    net.asked();
  });
}
