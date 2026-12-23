import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refusal, refusals, RequestError } from '../src/server/errors.ts';
import type { HoleKinds } from '../src/shared/texts/errors/kinds.ts';
import { setLanguage } from '../src/shared/texts/index.ts';

const phrases = {
  gone: 'No existe esa sala.',
  busy: 'Ya hay una corrida en curso en la sala {room}.',
  in_file: '{path}: {problem}',
  too_many: { one: 'Hasta {count} imagen por mensaje.', other: 'Hasta {count} imágenes por mensaje.' },
  missing: { one: 'Falta la respuesta de {names}.', other: 'Faltan las respuestas de {names}.' },
  raised: 'El tope pasó de {from} a {to}.',
  odd_hole: 'Hueco raro: {__proto__}.',
} as const;
const kinds = { in_file: { problem: 'problem' }, missing: { names: 'list' }, raised: { from: 'number', to: 'number' } } as const satisfies HoleKinds<typeof phrases>;
const refuse = refusals<typeof phrases, typeof kinds>(phrases);

test('el servidor escribe el error desde la frase original y guarda código y valores', () => {
  assert.deepEqual(refusal(409, 'client_id_reused').problem, { message: 'Ese client_id ya se usó con otro mensaje.', code: 'client_id_reused' });
  assert.equal(refusal(409, 'client_id_reused').statusCode, 409);
  assert.deepEqual(refuse(404, 'gone').problem, { message: 'No existe esa sala.', code: 'gone' });
  assert.deepEqual(refuse(409, 'busy', { room: 'Plan {count}' }).problem, {
    message: 'Ya hay una corrida en curso en la sala Plan {count}.',
    code: 'busy',
    values: { room: 'Plan {count}' },
  });
  assert.equal(refuse(400, 'too_many', { count: 1 }).message, 'Hasta 1 imagen por mensaje.');
  assert.equal(refuse(400, 'too_many', { count: 4 }).message, 'Hasta 4 imágenes por mensaje.');
  assert.deepEqual(refuse(409, 'missing', { names: ['Ana', 'Beto'], count: 2 }).problem, {
    message: 'Faltan las respuestas de Ana y Beto.',
    code: 'missing',
    values: { names: ['Ana', 'Beto'], count: 2 },
  });
  assert.equal(refuse(409, 'raised', { from: 6, to: 12 }).message, 'El tope pasó de 6 a 12.');
  assert.deepEqual(refuse(409, 'odd_hole', { ['__proto__']: 'Plan' }).problem, { message: 'Hueco raro: Plan.', code: 'odd_hole', values: { ['__proto__']: 'Plan' } });
  assert.deepEqual(new RequestError(409, 'Escrito a mano.').problem, { message: 'Escrito a mano.' });
  const code = 'not_own';
  assert.equal(refusal(409, code).code, 'not_own');
  const anyOf = (which: 'internal' | 'not_own') => refusal(409, which);
  assert.equal(anyOf('internal').message, 'Error interno del servidor.');
});

test('de lo que recibe, un error se lleva solo los huecos de su frase', () => {
  const withMore = { room: 'Plan', detail: 'no es un hueco de la frase' };
  assert.deepEqual(refuse(409, 'busy', withMore).problem, { message: 'Ya hay una corrida en curso en la sala Plan.', code: 'busy', values: { room: 'Plan' } });
  const counted = { names: ['Ana'], count: 1, detail: 'tampoco' };
  assert.deepEqual(refuse(409, 'missing', counted).problem.values, { names: ['Ana'], count: 1 });
});

test('un error que lleva otro adentro lo escribe en su frase y lo manda entero', () => {
  const inner = refuse(409, 'busy', { room: 'Plan' });
  const outer = refuse(409, 'in_file', { path: 'src/a.ts', problem: inner });
  assert.deepEqual(outer.problem, {
    message: 'src/a.ts: Ya hay una corrida en curso en la sala Plan.',
    code: 'in_file',
    values: { path: 'src/a.ts', problem: { message: 'Ya hay una corrida en curso en la sala Plan.', code: 'busy', values: { room: 'Plan' } } },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(outer.problem)), outer.problem);
});

test('el mensaje de un error sale en español aunque la pantalla esté en otro idioma', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.equal(refusal(500, 'internal').message, 'Error interno del servidor.');
  assert.equal(refuse(409, 'missing', { names: ['Ana', 'Beto'], count: 2 }).message, 'Faltan las respuestas de Ana y Beto.');
});

export function wrongUses(): void {
  const inner = refuse(404, 'gone');
  // @ts-expect-error un código que no existe
  refuse(409, 'nope');
  // @ts-expect-error un código que no existe en el catálogo de Salas
  refusal(409, 'busy');
  // @ts-expect-error faltan los valores
  refuse(409, 'busy');
  // @ts-expect-error un hueco que la frase no tiene
  refuse(409, 'busy', { room: 'a', other: 'b' });
  // @ts-expect-error falta un hueco
  refuse(409, 'in_file', { path: 'a' });
  // @ts-expect-error una frase sin huecos no recibe valores
  refuse(404, 'gone', { room: 'a' });
  // @ts-expect-error una frase con formas pide count
  refuse(409, 'missing', { names: ['Ana'] });
  // @ts-expect-error una lista no entra en un hueco de texto
  refuse(409, 'busy', { room: ['a', 'b'] });
  // @ts-expect-error un número no entra en un hueco de texto
  refuse(409, 'busy', { room: 7 });
  // @ts-expect-error un texto no entra en un hueco de número
  refuse(409, 'raised', { from: '6', to: 12 });
  // @ts-expect-error un error anidado no entra en un hueco de texto
  refuse(409, 'in_file', { path: inner, problem: inner });
  // @ts-expect-error un texto no entra en un hueco de error anidado
  refuse(409, 'in_file', { path: 'a', problem: 'ya escrito' });
  // @ts-expect-error un texto no entra en un hueco de lista
  refuse(409, 'missing', { names: 'Ana', count: 1 });
  const either = (code: 'gone' | 'too_many') =>
    // @ts-expect-error con el código sin estrechar no se sabe qué valores pide
    refuse(400, code);
  either('gone');
  // @ts-expect-error un código no se pone a mano: sale de su frase
  new RequestError(409, 'Otra frase.', 'gone');
  // @ts-expect-error una lista no se declara en una frase fija
  ({ busy: { room: 'list' } }) satisfies HoleKinds<typeof phrases>;
  // @ts-expect-error tampoco al armar los rechazos
  refusals<typeof phrases, { busy: { room: 'list' } }>(phrases);
  const loose: { busy: string } = { busy: 'La sala {room} está ocupada.' };
  // @ts-expect-error sin sus literales, una frase no dice qué huecos tiene
  refusals<typeof loose, Record<never, never>>(loose);
  // @ts-expect-error no se declara un hueco que la frase no tiene
  ({ busy: { other: 'number' } }) satisfies HoleKinds<typeof phrases>;
  // @ts-expect-error count no se declara: es siempre un número
  ({ too_many: { count: 'number' } }) satisfies HoleKinds<typeof phrases>;
}
