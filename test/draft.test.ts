import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCommitDrafts, writeCommitDrafts } from '../src/web/draft.ts';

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
