import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExternalQuotas, QUOTA_CAPACITY, QuotaError, REFILL_MS, type QuotaResource } from '../src/server/external-quotas.ts';

function rejected(work: () => unknown): QuotaError {
  try { work(); } catch (error) {
    assert.ok(error instanceof QuotaError);
    return error;
  }
  assert.fail('Debió rechazar por cupo');
}

for (const resource of Object.keys(QUOTA_CAPACITY) as QuotaResource[]) {
  test(`${resource}: capacidad, fracciones, reloj de calendario y reposición exacta`, () => {
    let now = 0;
    let wall = 1_800_000_000_000;
    const quotas = new ExternalQuotas(() => now, () => wall);
    const take = (units: number) => quotas.prepare('sala', 'ana', resource, units, null)();
    const capacity = QUOTA_CAPACITY[resource];
    take(capacity);
    const delay = Math.ceil(REFILL_MS / capacity);
    assert.equal(rejected(() => take(1)).details.retry_after_ms, delay);
    wall += 9_000_000;
    assert.equal(rejected(() => take(1)).details.retry_after_ms, delay);
    now = delay - 1;
    assert.equal(rejected(() => take(1)).details.retry_after_ms, 1);
    now++;
    take(1);
    now += REFILL_MS * 50;
    take(capacity);
    assert.equal(rejected(() => take(1)).details.retry_after_ms, delay);
  });
}

test('la reposición empieza al habilitarla, se congela y conserva el saldo al volver', () => {
  let now = 0;
  const quotas = new ExternalQuotas(() => now);
  quotas.prepare('s', 'a', 'doc_edit', 10, 'limited')();
  now = 900_000;
  quotas.sync('s', () => null);
  assert.equal(rejected(() => quotas.prepare('s', 'a', 'doc_edit', 1, null)).details.retry_after_ms, 30_000);
  now += 15_000;
  quotas.sync('s', () => 'paused');
  now += 900_000;
  quotas.sync('s', () => 'muted');
  now += 900_000;
  quotas.sync('s', () => null);
  assert.equal(rejected(() => quotas.prepare('s', 'a', 'doc_edit', 1, null)).details.retry_after_ms, 15_000);
  now += 15_000;
  quotas.prepare('s', 'a', 'doc_edit', 1, null)();
  quotas.sync('s', () => 'limited');
  now += 900_000;
  const error = rejected(() => quotas.prepare('s', 'a', 'doc_edit', 1, 'limited'));
  assert.deepEqual([error.details.retry_at, error.details.retry_after_ms, error.details.frozen], [null, null, 'limited']);
  quotas.reset('s');
  quotas.prepare('s', 'a', 'doc_edit', 10, 'limited')();
});

test('las cuentas aíslan identidades, salas y recursos; no cobran una preparación sin confirmar', () => {
  const quotas = new ExternalQuotas(() => 0);
  quotas.prepare('s', 'a', 'repo_edit', 100, null);
  quotas.prepare('s', 'a', 'repo_edit', 100, null)();
  rejected(() => quotas.prepare('s', 'a', 'repo_edit', 1, null));
  quotas.prepare('s', 'b', 'repo_edit', 100, null)();
  quotas.prepare('otra', 'a', 'repo_edit', 100, null)();
  quotas.prepare('s', 'a', 'doc_edit', 10, null)();
  quotas.reset('otra');
  rejected(() => quotas.prepare('s', 'a', 'repo_edit', 1, null));
});

test('la última lectura puede exceder el saldo una vez, y la deuda se repone antes de volver al disco', () => {
  let now = 0;
  const quotas = new ExternalQuotas(() => now);
  quotas.prepare('s', 'a', 'repo_read', 199_999, null)();
  quotas.prepare('s', 'a', 'repo_read', 1_001, null)();
  assert.equal(rejected(() => quotas.beforeRead('s', 'a', null)).details.retry_after_ms, 1_502);
  now = 1_501;
  assert.equal(rejected(() => quotas.beforeRead('s', 'a', null)).details.retry_after_ms, 1);
  now++;
  quotas.beforeRead('s', 'a', null);
  quotas.prepare('s', 'a', 'repo_read', 36_000, null)();
  now += 10 * REFILL_MS;
  quotas.prepare('s', 'a', 'repo_read', 200_000, null)();
  assert.equal(rejected(() => quotas.prepare('s', 'a', 'repo_read', 1, null)).details.retry_after_ms, 2);
});

test('un saldo inicial persistido se aplica una sola vez y el mensaje humano lo llena', () => {
  const quotas = new ExternalQuotas(() => 0);
  quotas.prepare('s', 'a', 'doc_edit', 1, 'limited', 1)();
  rejected(() => quotas.prepare('s', 'a', 'doc_edit', 1, 'limited', 10));
  quotas.reset('s');
  quotas.prepare('s', 'a', 'doc_edit', 10, 'limited', 0)();
});
