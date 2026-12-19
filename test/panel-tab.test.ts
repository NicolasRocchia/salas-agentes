import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enterRoom, openPending, pickTab, somethingArrived } from '../src/web/panelTab.ts';

test('una sala abre en lo que te toca o, si no hay nada, en el documento', () => {
  assert.equal(enterRoom(true).tab, 'pending');
  assert.equal(enterRoom(false).tab, 'document');
});

test('lo que llega abre «Te toca» solo si la persona no eligió otra pestaña en esa visita', () => {
  assert.equal(openPending(enterRoom(false)).tab, 'pending');
  assert.equal(openPending(enterRoom(true)).tab, 'pending');
  for (const tab of ['document', 'changes'] as const) assert.equal(openPending(pickTab(tab)).tab, tab);
});

test('cada cosa que llega cuenta, y cerrar una no es una llegada', () => {
  assert.equal(somethingArrived([], ['1']), true);
  assert.equal(somethingArrived(['1'], ['1', '2']), true);
  assert.equal(somethingArrived(['1', '2'], ['2', '3']), true);
  assert.equal(somethingArrived(['1', '2'], ['2']), false);
  assert.equal(somethingArrived(['1'], []), false);
});
