import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refusal } from '../src/server/errors.ts';
import { ExternalQuotas, QUOTA_CAPACITY, quotaDetails, REFILL_MS, type QuotaDetails, type QuotaResource } from '../src/server/external-quotas.ts';
import { failure } from '../src/server/tool-result.ts';
import { textsOf } from '../src/shared/texts/index.ts';
import { refusalOf } from './helpers.ts';

const RESOURCES = Object.keys(QUOTA_CAPACITY) as QuotaResource[];
const SPENT = {
  repo_read: 'Se agotó tu cupo de lectura del repo (200.000 bytes).',
  repo_edit: 'Se agotó tu cupo de edición del repo (100 ediciones).',
  doc_edit: 'Se agotó tu cupo de edición del documento (10 ediciones).',
};
const FROZEN = {
  limited: 'La sala tiene tope: el cupo se llena cuando escribe la persona; si quita el tope, empieza a reponerse solo.',
  paused: 'El cupo no se renueva mientras la sala esté en pausa.',
  stopped: 'El cupo no se renueva mientras la sala esté detenida.',
  muted: 'El cupo no se renueva mientras estés en silencio.',
};
const LISTEN =
  'Seguí escuchando con wait y un timeout de hasta 200: puede no avisar del cambio de esa condición. Cada vez que vuelva sin novedades, llamá a read y comprobá si cambió.';
const BEFORE =
  'Antes de reintentar, leé las novedades con read y comprobá que la tarea sigue vigente. Los permisos se revisan otra vez. No publiques un aviso por cada espera: avisá solo si alguien espera tu resultado.';
const refilling = (seconds: string, until: string) =>
  `Se renueva solo: podés reintentar en ${seconds}. Seguí escuchando con wait y until=${until}: si vuelve antes, aunque sea vacío, pedí la misma hora. El plazo puede cambiar si otra sesión tuya consume. No hace falta pedirle a la persona que escriba.`;

function failed(work: () => unknown) {
  try { work(); } catch (error) {
    return failure(error);
  }
  assert.fail('Debió rechazar');
}

function rejected(work: () => unknown): QuotaDetails {
  try { work(); } catch (error) {
    const details = quotaDetails(error);
    assert.ok(details);
    return details;
  }
  assert.fail('Debió rechazar por cupo');
}

for (const resource of RESOURCES) {
  test(`${resource}: capacidad, fracciones, reloj de calendario y reposición exacta`, () => {
    let now = 0;
    let wall = 1_800_000_000_000;
    const quotas = new ExternalQuotas(() => now, () => wall);
    const take = (units: number) => quotas.prepare('sala', 'ana', resource, units, null)();
    const capacity = QUOTA_CAPACITY[resource];
    take(capacity);
    const delay = Math.ceil(REFILL_MS / capacity);
    assert.equal(rejected(() => take(1)).retry_after_ms, delay);
    wall += 9_000_000;
    assert.equal(rejected(() => take(1)).retry_after_ms, delay);
    now = delay - 1;
    assert.equal(rejected(() => take(1)).retry_after_ms, 1);
    now++;
    take(1);
    now += REFILL_MS * 50;
    take(capacity);
    assert.equal(rejected(() => take(1)).retry_after_ms, delay);
  });
}

test('la reposición empieza al habilitarla, se congela y conserva el saldo al volver', () => {
  let now = 0;
  const quotas = new ExternalQuotas(() => now);
  quotas.prepare('s', 'a', 'doc_edit', 10, 'limited')();
  now = 900_000;
  quotas.sync('s', () => null);
  assert.equal(rejected(() => quotas.prepare('s', 'a', 'doc_edit', 1, null)).retry_after_ms, 30_000);
  now += 15_000;
  quotas.sync('s', () => 'paused');
  now += 900_000;
  quotas.sync('s', () => 'muted');
  now += 900_000;
  quotas.sync('s', () => null);
  assert.equal(rejected(() => quotas.prepare('s', 'a', 'doc_edit', 1, null)).retry_after_ms, 15_000);
  now += 15_000;
  quotas.prepare('s', 'a', 'doc_edit', 1, null)();
  quotas.sync('s', () => 'limited');
  now += 900_000;
  const error = rejected(() => quotas.prepare('s', 'a', 'doc_edit', 1, 'limited'));
  assert.deepEqual([error.retry_at, error.retry_after_ms, error.frozen], [null, null, 'limited']);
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
  assert.equal(rejected(() => quotas.beforeRead('s', 'a', null)).retry_after_ms, 1_502);
  now = 1_501;
  assert.equal(rejected(() => quotas.beforeRead('s', 'a', null)).retry_after_ms, 1);
  now++;
  quotas.beforeRead('s', 'a', null);
  quotas.prepare('s', 'a', 'repo_read', 36_000, null)();
  now += 10 * REFILL_MS;
  quotas.prepare('s', 'a', 'repo_read', 200_000, null)();
  assert.equal(rejected(() => quotas.prepare('s', 'a', 'repo_read', 1, null)).retry_after_ms, 2);
});

test('un saldo inicial persistido se aplica una sola vez y el mensaje humano lo llena', () => {
  const quotas = new ExternalQuotas(() => 0);
  quotas.prepare('s', 'a', 'doc_edit', 1, 'limited', 1)();
  rejected(() => quotas.prepare('s', 'a', 'doc_edit', 1, 'limited', 10));
  quotas.reset('s');
  quotas.prepare('s', 'a', 'doc_edit', 10, 'limited', 0)();
});

test('con el cupo agotado y sin reposición, el agente lee por qué y su programa recibe los datos, con cada recurso y cada estado', () => {
  for (const resource of RESOURCES) {
    for (const frozen of ['limited', 'paused', 'stopped', 'muted'] as const) {
      const quotas = new ExternalQuotas(() => 0);
      quotas.prepare('s', 'a', resource, QUOTA_CAPACITY[resource], frozen)();
      const take = () => quotas.prepare('s', 'a', resource, 1, frozen);
      assert.deepEqual(refusalOf(take), [429, 'quota_exhausted_frozen'], `${resource}, ${frozen}`);
      assert.deepEqual(failed(take), {
        content: [{ type: 'text', text: `${SPENT[resource]} ${FROZEN[frozen]} ${LISTEN} ${BEFORE}` }],
        isError: true,
        structuredContent: { code: 'resource_quota', resource, retry_after_ms: null, retry_at: null, frozen },
      });
    }
  }
  const quotas = new ExternalQuotas(() => 0);
  quotas.prepare('s', 'a', 'repo_read', 200_000, 'paused')();
  assert.deepEqual(failed(() => quotas.beforeRead('s', 'a', 'paused')).content, [
    {
      type: 'text',
      text: 'Se agotó tu cupo de lectura del repo (200.000 bytes). El cupo no se renueva mientras la sala esté en pausa. Seguí escuchando con wait y un timeout de hasta 200: puede no avisar del cambio de esa condición. Cada vez que vuelva sin novedades, llamá a read y comprobá si cambió. Antes de reintentar, leé las novedades con read y comprobá que la tarea sigue vigente. Los permisos se revisan otra vez. No publiques un aviso por cada espera: avisá solo si alguien espera tu resultado.',
    },
  ]);
});

test('con reposición, los segundos de la frase se redondean hacia arriba y su hora es la misma que reciben los datos', () => {
  const wall = Date.parse('2027-01-15T08:00:00.000Z');
  const cases = [
    ['repo_read', 0, 2, '1 segundo', '2027-01-15T08:00:00.002Z'],
    ['repo_edit', 0, 3_000, '3 segundos', '2027-01-15T08:00:03.000Z'],
    ['repo_edit', 1, 2_999, '3 segundos', '2027-01-15T08:00:02.999Z'],
    ['repo_edit', 1_999, 1_001, '2 segundos', '2027-01-15T08:00:01.001Z'],
    ['repo_edit', 2_000, 1_000, '1 segundo', '2027-01-15T08:00:01.000Z'],
    ['doc_edit', 0, 30_000, '30 segundos', '2027-01-15T08:00:30.000Z'],
  ] as const;
  for (const [resource, elapsed, delay, seconds, until] of cases) {
    let now = 0;
    const quotas = new ExternalQuotas(() => now, () => wall);
    quotas.prepare('s', 'a', resource, QUOTA_CAPACITY[resource], null)();
    now = elapsed;
    const take = () => quotas.prepare('s', 'a', resource, 1, null);
    assert.deepEqual(refusalOf(take), [429, 'quota_exhausted_refilling'], `${resource}, ${elapsed} ms`);
    assert.deepEqual(failed(take), {
      content: [{ type: 'text', text: `${SPENT[resource]} ${refilling(seconds, until)} ${BEFORE}` }],
      isError: true,
      structuredContent: { code: 'resource_quota', resource, retry_after_ms: delay, retry_at: until, frozen: null },
    });
  }
  const quotas = new ExternalQuotas(() => 0, () => wall);
  quotas.prepare('s', 'a', 'doc_edit', 10, null)();
  assert.deepEqual(failed(() => quotas.prepare('s', 'a', 'doc_edit', 1, null)).content, [
    {
      type: 'text',
      text: 'Se agotó tu cupo de edición del documento (10 ediciones). Se renueva solo: podés reintentar en 30 segundos. Seguí escuchando con wait y until=2027-01-15T08:00:30.000Z: si vuelve antes, aunque sea vacío, pedí la misma hora. El plazo puede cambiar si otra sesión tuya consume. No hace falta pedirle a la persona que escriba. Antes de reintentar, leé las novedades con read y comprobá que la tarea sigue vigente. Los permisos se revisan otra vez. No publiques un aviso por cada espera: avisá solo si alguien espera tu resultado.',
    },
  ]);
});

test('solo el cupo agotado lleva datos para el programa del agente', () => {
  const quotas = new ExternalQuotas(() => 0);
  for (const units of [11, -1, 0.5]) {
    const over = () => quotas.prepare('s', 'a', 'doc_edit', units, null);
    assert.deepEqual(refusalOf(over), [400, 'quota_over_capacity'], String(units));
    assert.deepEqual(failed(over), { content: [{ type: 'text', text: 'La operación supera la capacidad del cupo. Pedí una respuesta más chica.' }], isError: true });
  }
  assert.deepEqual(failure(refusal(409, 'turn_over')), { content: [{ type: 'text', text: 'Tu turno ya terminó.' }], isError: true });
});

test('la cantidad que dice cada frase de cupo agotado es la que se aplica', () => {
  for (const [language, locale] of [['es', 'es-AR'], ['en', 'en']] as const) {
    const phrases = textsOf(language).errors;
    const said = { repo_read: phrases.quota_spent_repo_read, repo_edit: phrases.quota_spent_repo_edit, doc_edit: phrases.quota_spent_doc_edit };
    for (const resource of RESOURCES) assert.ok(said[resource].includes(`(${QUOTA_CAPACITY[resource].toLocaleString(locale)} `), `${resource} en ${language}`);
  }
});
