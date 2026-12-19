import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enterRoom, FIRST_VIEW, openPending, pickTab, somethingArrived } from '../src/web/panelTab.ts';

test('una sala abre en lo que te toca o, si no hay nada, en la pestaña de siempre', () => {
  assert.equal(enterRoom(FIRST_VIEW, true).tab, 'pending');
  assert.equal(enterRoom(FIRST_VIEW, false).tab, 'agents');
  const reading = pickTab(FIRST_VIEW, 'document');
  assert.equal(enterRoom(reading, true).tab, 'pending');
  assert.equal(enterRoom(enterRoom(reading, true), false).tab, 'document');
});

test('pasar por «Te toca» o por «Cambios» no cambia la pestaña de siempre', () => {
  for (const tab of ['pending', 'changes'] as const) {
    const passing = pickTab(pickTab(FIRST_VIEW, 'document'), tab);
    assert.equal(passing.tab, tab);
    assert.equal(enterRoom(passing, false).tab, 'document');
  }
});

test('lo que llega abre «Te toca» solo si la persona no eligió otra pestaña', () => {
  assert.equal(openPending(enterRoom(FIRST_VIEW, false)).tab, 'pending');
  assert.equal(openPending(pickTab(FIRST_VIEW, 'agents')).tab, 'agents');
  assert.equal(openPending(pickTab(FIRST_VIEW, 'changes')).tab, 'changes');
  assert.equal(openPending(enterRoom(pickTab(FIRST_VIEW, 'document'), false)).tab, 'document');
  assert.equal(openPending(enterRoom(pickTab(FIRST_VIEW, 'agents'), false)).tab, 'pending');
});

test('cada cosa que llega cuenta, y cerrar una no es una llegada', () => {
  assert.equal(somethingArrived([], ['1']), true);
  assert.equal(somethingArrived(['1'], ['1', '2']), true);
  assert.equal(somethingArrived(['1', '2'], ['2', '3']), true);
  assert.equal(somethingArrived(['1', '2'], ['2']), false);
  assert.equal(somethingArrived(['1'], []), false);
});
