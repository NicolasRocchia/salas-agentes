import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage } from '../src/shared/texts/index.ts';
import { prepare } from '../src/web/prepared.ts';

test('una mención se agrega una sola vez', () => {
  assert.equal(prepare('', { mention: '@Ana,' }), '@Ana, ');
  assert.equal(prepare('hola', { mention: '@Ana,' }), 'hola @Ana, ');
  assert.equal(prepare('@ana, mirá', { mention: '@Ana,' }), '@ana, mirá');
});

test('cada archivo para ajustar va en su renglón, y al agente se lo nombra una vez', () => {
  const first = prepare('', { name: 'Codi', path: 'src/a.ts' });
  assert.equal(first, '@Codi, en `src/a.ts`: ');
  const second = prepare(`${first}sacá el log`, { name: 'Codi', path: 'src/b.ts' });
  assert.equal(second, '@Codi, en `src/a.ts`: sacá el log\nEn `src/b.ts`: ');
  assert.equal(prepare(second, { name: 'Codi', path: 'src/b.ts' }), second, 'tocarlo dos veces no lo repite');
  assert.equal(prepare(first, { name: 'Beto', path: 'src/a.ts' }), '@Codi, en `src/a.ts`:\n@Beto, en `src/a.ts`: ', 'si cambió quién edita, hay que nombrarlo');
  assert.equal(prepare('Gracias', { name: 'Codi', path: 'src/a.ts' }), 'Gracias\n@Codi, en `src/a.ts`: ');
});

test('el pedido de un ajuste sale en el idioma de la pantalla', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const first = prepare('', { name: 'Codi', path: 'src/a.ts' });
  assert.equal(first, '@Codi, in `src/a.ts`: ');
  const second = prepare(`${first}drop the log`, { name: 'Codi', path: 'src/b.ts' });
  assert.equal(second, '@Codi, in `src/a.ts`: drop the log\nIn `src/b.ts`: ');
  assert.equal(prepare(second, { name: 'Codi', path: 'src/b.ts' }), second);
});
