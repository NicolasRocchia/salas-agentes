import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Room } from '../../src/shared/types.ts';
import { following } from './mount.ts';
import {
  AGENTS,
  ANA,
  CARO,
  GUEST,
  HUMAN,
  LOCKED,
  ON,
  OTHER,
  REPO,
  answer,
  asDesktop,
  askOf,
  broken,
  coded,
  es,
  held,
  pick,
  press,
  repoBlock,
  room,
  said,
  sent,
  silent,
  stage,
  type Answer,
  type Code,
  type Lines,
  type Said,
} from './settings-stage.ts';

// En su propio archivo: la pantalla mira una sola vez, al cargarse, si corre en la app de escritorio.
asDesktop();

const BUTTONS = 'section[aria-labelledby="repo-title"] .row button';
const READERS: [string, string][] = [['Beto', ON], ['Caro', '']];
const WITH_REPO = { repo: REPO, agents: AGENTS, readers: READERS };
const picked = (path: string | null) => answer({ path });

const STATES: [name: string, shown: Room, tree: (P: Said) => Lines][] = [
  ['sin repo', room(), (P) => repoBlock(P)],
  ['con repo', room({ repo: REPO }), (P) => repoBlock(P, WITH_REPO)],
  ['con cambios pendientes', room({ repo: REPO, pendingChanges: 1 }), (P) => repoBlock(P, { ...WITH_REPO, pending: true })],
];

for (const [name, first, tree] of STATES) {
  test(`en la app de escritorio el repo se elige con un botón, en el idioma de la pantalla: ${name}`, async (t) => {
    const speak = following(t);
    const { block, parts, net, has } = await stage(t, first);
    assert.equal(has('#repo-path'), false);
    await said(speak, () => block('repo'), tree, parts);
    net.asked();
  });
}

test('la carpeta que devuelve el selector se confirma si alguien la va a leer, y no se manda nada antes', async (t) => {
  const speak = following(t);
  const { net, block, parts, one, has } = await stage(t, room());
  const choose = () => one(BUTTONS);
  const use = () => one('dialog dialog button.primary');
  const cancel = () => one('dialog dialog button.secondary');
  const ask = (P: Said, more?: { told?: string; busy?: boolean }) => askOf(P, OTHER, 'otro', [`p "${P.ask.will.two}"`], more);

  const picking = held();
  net.next.push(picking.answer);
  choose().focus();
  await press(choose());
  net.asked(sent.picker);
  await said(speak, () => block('repo'), (P) => repoBlock(P, { busy: true }), parts);
  await picking.release(picked(null));
  assert.deepEqual(block('repo'), repoBlock(es));
  net.asked();

  net.next.push(picked(OTHER));
  await press(choose());
  net.asked(sent.picker);
  assert.equal(document.activeElement, cancel());
  await said(speak, () => block('repo'), (P) => repoBlock(P, { ask: ask(P) }), () => [document.activeElement, ...parts()]);
  await press(cancel());
  assert.equal(document.activeElement, choose());
  assert.deepEqual(block('repo'), repoBlock(es));
  net.asked();

  net.next.push(picked(OTHER), coded(409, 'blind_round_running'));
  await press(choose());
  await press(use());
  net.asked(sent.picker, sent.repo(OTHER));
  await said(speak, () => block('repo'), (P) => repoBlock(P, { ask: ask(P, { told: P.told.blind_round_running }) }), parts);

  const pending = held();
  net.next.push(pending.answer);
  await press(use());
  net.asked(sent.repo(OTHER));
  await said(speak, () => block('repo'), (P) => repoBlock(P, { busy: true, ask: ask(P, { busy: true }) }), parts);
  await pending.release(answer(room({ repo: OTHER })));
  assert.deepEqual(block('repo'), repoBlock(es));
  assert.equal(has('dialog dialog'), false);
  net.asked();
});

test('cambiar el repo avisa que el editor deja de editar, y elegir la misma carpeta no hace nada', async (t) => {
  const speak = following(t);
  const { net, block, parts, one, all } = await stage(t, room({ repo: REPO, editor: 'beto' }));
  const view = { repo: REPO, agents: AGENTS, edits: true, own: 'Beto', readers: [['Beto', LOCKED], ['Caro', '']] as [string, string][] };
  const change = () => all(BUTTONS)[0]!;

  net.next.push(picked(REPO));
  await press(change());
  net.asked(sent.picker);
  assert.deepEqual(block('repo'), repoBlock(es, view));

  net.next.push(picked(OTHER));
  await press(change());
  net.asked(sent.picker);
  const lines = (P: Said) => [`p "${P.ask.will.two}"`, `p.muted "${P.ask.stopsEditing('Beto')}"`];
  await said(speak, () => block('repo'), (P) => repoBlock(P, { ...view, ask: askOf(P, OTHER, 'otro', lines(P)) }), parts);
  await press(one('dialog dialog button.secondary'));
  assert.deepEqual(block('repo'), repoBlock(es, view));

  net.next.push(answer(room()));
  await press(all(BUTTONS)[1]!);
  net.asked(sent.repo(null));
});

test('con cambios pendientes y un pedido en curso, el repo sigue sin poder cambiarse ni quitarse', async (t) => {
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

const LATE: [name: string, first: Room, then: Room, lines: ((P: Said) => Lines) | null][] = [
  ['entra un agente', room({ participants: [HUMAN, CARO] }), room({ participants: [HUMAN, CARO, ANA] }), (P) => [`p "${P.ask.will.one}"`]],
  ['sale el único agente', room({ participants: [HUMAN, ANA] }), room({ participants: [HUMAN] }), null],
  ['se va de la sala un agente que la leía', room({ participants: [HUMAN] }), room({ participants: [HUMAN], absentReaders: ['Dani'] }), (P) => [`p.muted "${P.ask.back.one}"`]],
  ['deja de contar el único que se había ido', room({ participants: [HUMAN], absentReaders: ['Dani'] }), room({ participants: [HUMAN] }), null],
];

for (const [name, first, then, lines] of LATE) {
  test(`quién va a leer la carpeta se mira cuando el selector la devuelve: ${name}`, async (t) => {
    const speak = following(t);
    const { net, block, parts, one, has, arrive } = await stage(t, first);
    const picking = held();
    net.next.push(picking.answer);
    await press(one(BUTTONS));
    await arrive(then);
    await picking.release(picked(OTHER));
    if (lines) {
      net.asked(sent.picker);
      await said(speak, () => block('repo'), (P) => repoBlock(P, { ask: askOf(P, OTHER, 'otro', lines(P)) }), parts);
    } else {
      net.asked(sent.picker, sent.repo(OTHER));
      assert.equal(has('dialog dialog'), false);
    }
  });
}

test('un editor conectado por su cuenta que no tenía la lectura no cuenta entre los que van a leer', async (t) => {
  const { net, all, has } = await stage(t, room({ repo: REPO, editor: 'caro', participants: [HUMAN, { ...CARO, readsRepo: true }, GUEST] }));
  net.next.push(picked(null));
  await press(all(BUTTONS)[0]!);
  net.asked(sent.picker);
  net.next.push(picked(OTHER));
  await press(all(BUTTONS)[0]!);
  net.asked(sent.picker, sent.repo(OTHER));
  assert.equal(has('dialog dialog'), false);
});

test('lo que falla al elegir la carpeta se lee en el idioma de la pantalla, y elegir de nuevo lo borra', async (t) => {
  const speak = following(t);
  const { net, block, parts, one } = await stage(t, room({ participants: [HUMAN, CARO, GUEST] }));
  const refusals: [Code, Answer][] = [
    ['picker_app_only', coded(404, 'picker_app_only')],
    ['internal', coded(500, 'internal')],
    ['unanswered', silent],
    ['status', broken],
  ];
  for (const [code, reply] of refusals) {
    net.next.push(reply);
    await press(one(BUTTONS));
    net.asked(sent.picker);
    await said(speak, () => block('repo'), (P) => repoBlock(P, { told: P.told[code] }), parts);
  }

  net.next.push(picked(OTHER), coded(400, 'repo_folder_not_git'));
  await press(one(BUTTONS));
  net.asked(sent.picker, sent.repo(OTHER));
  await said(speak, () => block('repo'), (P) => repoBlock(P, { told: P.told.repo_folder_not_git }), parts);

  net.next.push(picked(null));
  await press(one(BUTTONS));
  net.asked(sent.picker);
  assert.deepEqual(block('repo'), repoBlock(es));
});
