import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installedLanguage } from '../../src/web/language.ts';

test('la pantalla espera el idioma de la instalación: vuelve a preguntar hasta que le contestan uno que conoce', async () => {
  const answers: (() => unknown)[] = [
    () => {
      throw new TypeError('fetch failed');
    },
    () => null,
    () => 'en',
    () => ({}),
    () => ({ language: 'fr' }),
    () => ({ language: 7 }),
    () => ({ language: 'en' }),
    () => assert.fail('Ya tenía el idioma.'),
  ];
  const waits: number[] = [];
  let asked = 0;
  const language = await installedLanguage(
    async () => answers[asked++]!(),
    async (ms) => {
      assert.ok(asked < answers.length, 'Siguió preguntando después de la respuesta que valía.');
      waits.push(ms);
    },
  );
  assert.equal(language, 'en');
  assert.equal(asked, 7);
  assert.deepEqual(waits, Array(6).fill(1000));
});

test('con la primera respuesta que vale no espera', async () => {
  const language = await installedLanguage(
    async () => ({ language: 'es' }),
    async () => assert.fail('No tenía que esperar.'),
  );
  assert.equal(language, 'es');
});

test('se lo pide al servidor sin usar una respuesta guardada, y una que no es buena cuenta como falta de respuesta', async (t) => {
  const replies = [new Response('{"language":"en"}', { status: 503 }), new Response('<html>', { status: 200 }), Response.json({ language: 'en' })];
  const asked: unknown[][] = [];
  t.mock.method(globalThis, 'fetch', async (...request: unknown[]) => {
    asked.push(request);
    return replies.shift()!;
  });
  let waits = 0;
  const wait = async () => {
    assert.ok(replies.length > 0, 'Siguió preguntando después de la respuesta que valía.');
    waits++;
  };
  assert.equal(await installedLanguage(undefined, wait), 'en');
  assert.deepEqual(asked.map(([path, { cache, signal }]: any[]) => [path, cache, signal instanceof AbortSignal && !signal.aborted]), Array(3).fill(['/api/language', 'no-store', true]));
  assert.equal(waits, 2);
});

test('un pedido que no termina se corta al vencer el plazo, y vuelve a preguntar', async () => {
  const signals: AbortSignal[] = [];
  let waits = 0;
  const started = Date.now();
  const language = await installedLanguage(
    (signal) => {
      signals.push(signal);
      if (signals.length > 1) return Promise.resolve({ language: 'en' });
      return new Promise((_, reject) => {
        const tired = setTimeout(() => reject(new Error('Nadie cortó el pedido.')), 2000);
        signal.addEventListener('abort', () => {
          clearTimeout(tired);
          reject(signal.reason);
        });
      });
    },
    async () => void waits++,
    20,
  );
  assert.equal(language, 'en');
  assert.deepEqual([signals.length, waits, signals[0]!.aborted, signals[0]!.reason.name, signals[1]!.aborted], [2, 1, true, 'TimeoutError', false]);
  assert.ok(Date.now() - started < 5000, 'Esperó el plazo de siempre y no el que le pasaron.');
});
