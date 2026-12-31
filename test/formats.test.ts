import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { displayFormats, firstVisible, formatsFor, recordFormats, wholeFrom, wholeWithin } from '../src/shared/formats.ts';
import { LANGUAGES, setLanguage } from '../src/shared/texts/index.ts';

const moment = new Date(2026, 11, 21, 9, 5).getTime();

test('el registro arma listas, números, duraciones y fechas en español', () => {
  assert.equal(recordFormats.list([]), '');
  assert.equal(recordFormats.list(['Ana']), 'Ana');
  assert.equal(recordFormats.list(['Ana', 'Beto', 'Inés']), 'Ana, Beto e Inés');
  assert.equal(recordFormats.number(100_000), '100.000');
  assert.equal(recordFormats.seconds(1), '1 segundo');
  assert.equal(recordFormats.seconds(89.6), '90 segundos');
  assert.equal(recordFormats.minutes(1), '1 minuto');
  assert.equal(recordFormats.minutes(1.5), '1,5 minutos');
  assert.equal(recordFormats.day(moment), 'lunes 21 de diciembre');
  assert.equal(recordFormats.dayWithYear(moment), 'lunes 21 de diciembre de 2026');
  assert.equal(recordFormats.shortDay(moment), '21/12');
  assert.equal(recordFormats.shortDayWithYear(moment), '21/12/2026');
  assert.equal(recordFormats.time(moment), '09:05');
  assert.equal(recordFormats.dateTime(new Date(moment)), '21/12/26, 09:05');
});

test('otro idioma sale del mismo lugar, con los mismos pedidos', () => {
  const english = formatsFor('en');
  assert.equal(english.list(['Ana', 'Beto', 'Inés']), 'Ana, Beto, and Inés');
  assert.equal(english.number(100_000), '100,000');
  assert.equal(english.minutes(1.5), '1.5 minutes');
  assert.equal(english.day(moment), 'Monday, December 21');
  assert.equal(english.dayWithYear(moment), 'Monday, December 21, 2026');
  assert.equal(formatsFor('en'), english);
});

test('con idioma y región distintos, las palabras salen del idioma y los números, de la región', () => {
  const mixed = formatsFor('en', 'es-AR');
  assert.equal(mixed.list(['Ana', 'Beto', 'Inés']), 'Ana, Beto, and Inés');
  assert.equal(mixed.minutes(1.5), '1.5 minutes');
  assert.equal(mixed.day(moment), 'Monday, December 21');
  assert.equal(mixed.dayWithYear(moment), 'Monday, December 21, 2026');
  assert.equal(mixed.number(100_000), '100.000');
  assert.equal(mixed.shortDay(moment), '21/12');
  assert.equal(mixed.shortDayWithYear(moment), '21/12/2026');
  assert.equal(mixed.time(moment), '09:05');
  assert.equal(mixed.dateTime(new Date(moment)), '21/12/26, 09:05');
  assert.equal(formatsFor('en', 'es-AR'), mixed);
  assert.notEqual(formatsFor('en'), mixed);
});

test('el plural elige la forma con las reglas del idioma, y none es el cero exacto', () => {
  const forms = { none: 'ninguno', one: 'uno', other: 'varios' };
  assert.deepEqual([0, 1, 2, 1_000_000].map((count) => recordFormats.plural(count, forms)), ['ninguno', 'uno', 'varios', 'varios']);
  assert.equal(recordFormats.plural(0, { one: 'uno', other: 'varios' }), 'varios');
  const russian = { one: 'один', few: 'несколько', many: 'много', other: 'дробь' };
  assert.deepEqual([0, 1, 3, 5, 21, 1.5].map((count) => formatsFor('ru').plural(count, russian)), ['много', 'один', 'несколько', 'много', 'один', 'дробь']);
  assert.equal(formatsFor('ru').plural(5, { one: 'один', other: 'остальные' }), 'остальные');
});

test('la pantalla sigue al idioma elegido sin cambiar de región', (t) => {
  t.after(() => setLanguage('es'));
  assert.equal(displayFormats(), recordFormats);
  setLanguage('en');
  assert.equal(displayFormats(), formatsFor('en', 'es-AR'));
  assert.equal(recordFormats.day(moment), 'lunes 21 de diciembre');
  setLanguage('es');
  assert.equal(displayFormats(), recordFormats);
});

test('lo que entra de un texto en un largo no parte un carácter visible', () => {
  assert.equal(wholeWithin('a🇦🇷b', 1), 'a');
  assert.equal(wholeWithin('a🇦🇷b', 3), 'a');
  assert.equal(wholeWithin('a🇦🇷b', 5), 'a🇦🇷');
  assert.equal(wholeWithin('ae\u0301', 2), 'a');
  assert.equal(wholeWithin('ab', 2), 'ab');
  assert.equal(wholeWithin('ab', 9), 'ab');
  assert.equal(wholeWithin('ab', 0), '');
  assert.equal(wholeWithin('🐝', -1), '');
});

test('lo que queda de un texto desde una posición empieza en un carácter visible entero', () => {
  assert.equal(wholeFrom('a🇦🇷b', 1), '🇦🇷b');
  assert.equal(wholeFrom('a🇦🇷b', 2), 'b');
  assert.equal(wholeFrom('a🇦🇷b', 4), 'b');
  assert.equal(wholeFrom('a🇦🇷b', 5), 'b');
  assert.equal(wholeFrom('ae\u0301b', 2), 'b');
  assert.equal(wholeFrom('ab', 0), 'ab');
  assert.equal(wholeFrom('ab', 2), '');
  assert.equal(wholeFrom('ab', 9), '');
  assert.equal(wholeFrom('ab', -1), 'ab');
});

test('los primeros caracteres de un texto se cuentan como se ven', () => {
  const text = 'a🇦🇷e\u0301👩‍👩‍👧b';
  assert.equal(firstVisible(text, 0), '');
  assert.equal(firstVisible(text, 2), 'a🇦🇷');
  assert.equal(firstVisible(text, 3), 'a🇦🇷e\u0301');
  assert.equal(firstVisible(text, 4), 'a🇦🇷e\u0301👩‍👩‍👧');
  assert.equal(firstVisible(text, 5), text);
  assert.equal(firstVisible(text, 9), text);
  assert.equal(firstVisible(text, -1), '');
});

test('ningún otro archivo arma formatos, nombra un idioma ni cambia el de los formatos por su cuenta', () => {
  const src = join(import.meta.dirname, '..', 'src');
  const names = new Set(Object.entries(LANGUAGES).flatMap(([language, { tag }]) => [language, tag]));
  const named = new RegExp(`(['"\`])(${[...names].join('|')})\\1`);
  const list = 'shared/texts/index.ts';
  const own = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /\.tsx?$/.test(file) && file !== 'shared/formats.ts')
    .filter((file) => {
      const source = readFileSync(join(src, file), 'utf8');
      return /\bIntl\.|\.toLocale\w*String\(/.test(source) || (file !== list && (named.test(source) || /\bsetDisplayLanguage\b/.test(source)));
    });
  assert.deepEqual(own, [], `Los formatos que dependen del idioma se piden a src/shared/formats.ts. Los idiomas se nombran solo en src/${list}, y el idioma se cambia con setLanguage.`);
});
