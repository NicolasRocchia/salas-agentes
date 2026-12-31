import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepMesaDraft, keepRaiseDrafts, readCommitDrafts, readMesaDraft, readRaiseDraft, writeCommitDrafts, writeMesaDraft, writeRaiseDraft } from '../src/web/draft.ts';

const stored = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  },
});

test('conserva el mensaje de commit de la persona aunque elija el del agente', () => {
  const mine = { text: 'mío', over: null };
  const both = { draft: { text: 'corregido', over: 'del agente' }, replaced: mine };
  assert.deepEqual(readCommitDrafts('sala'), { draft: null, replaced: null });
  for (const drafts of [{ draft: mine, replaced: null }, { draft: null, replaced: mine }, both]) {
    writeCommitDrafts('sala', drafts);
    assert.deepEqual(readCommitDrafts('sala'), drafts);
  }
  writeCommitDrafts('sala', { draft: { text: ' ', over: null }, replaced: mine });
  assert.deepEqual(readCommitDrafts('sala'), { draft: null, replaced: mine }, 'un campo vacío no se guarda');
  writeCommitDrafts('sala', { draft: null, replaced: null });
  assert.equal(stored.size, 0);
});

test('lo que se edita de una propuesta para la mesa se guarda por propuesta, y se va cuando la propuesta se cierra', () => {
  assert.equal(readRaiseDraft('sala', 7), null);
  writeRaiseDraft('sala', 7, 'con un ajuste');
  writeRaiseDraft('sala', 9, '');
  writeRaiseDraft('otra', 7, 'de otra sala');
  assert.deepEqual(
    [readRaiseDraft('sala', 7), readRaiseDraft('sala', 9), readRaiseDraft('sala', 8), readRaiseDraft('otra', 7)],
    ['con un ajuste', '', null, 'de otra sala'],
    'un campo vaciado sigue siendo una edición abierta',
  );
  keepRaiseDrafts('sala', [9, 12]);
  assert.deepEqual([readRaiseDraft('sala', 7), readRaiseDraft('sala', 9), readRaiseDraft('otra', 7)], [null, '', 'de otra sala']);
  writeRaiseDraft('sala', 9, null);
  keepRaiseDrafts('otra', []);
  assert.equal(stored.size, 0);
});

test('lo que se escribe para la mesa se guarda por sala y no pasa a otra mesa', () => {
  assert.equal(readMesaDraft('sala', 40), '');
  writeMesaDraft('sala', 40, 'a medio escribir');
  writeMesaDraft('otra', 12, 'de otra sala');
  assert.deepEqual([readMesaDraft('sala', 40), readMesaDraft('otra', 12)], ['a medio escribir', 'de otra sala']);
  writeMesaDraft('otra', 12, '');
  assert.equal(readMesaDraft('sala', 55), '', 'la sala salió de esa mesa y entró a otra');
  keepMesaDraft('sala', 40);
  assert.equal(readMesaDraft('sala', 40), 'a medio escribir', 'sigue en la misma mesa');
  keepMesaDraft('sala', 55);
  assert.equal(readMesaDraft('sala', 40), '', 'lo de la mesa anterior se borra');
  assert.equal(stored.size, 0);
  writeMesaDraft('sala', 55, 'otro');
  for (const old of [40, 0]) keepMesaDraft('sala', old);
  assert.equal(readMesaDraft('sala', 55), 'otro', 'una ventana con datos viejos, o que no sabe de la mesa, no borra lo de la mesa nueva');
  writeMesaDraft('sala', 55, '');
  assert.equal(stored.size, 0, 'un campo vacío no se guarda');
});
