import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatsFor, recordFormats } from '../src/shared/formats.ts';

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

test('ningún otro archivo arma formatos ni nombra un idioma por su cuenta', () => {
  const src = join(import.meta.dirname, '..', 'src');
  const own = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /\.tsx?$/.test(file) && file !== 'shared/formats.ts')
    .filter((file) => /\bIntl\.|\.toLocale\w*String\(|'es(-AR)?'/.test(readFileSync(join(src, file), 'utf8')));
  assert.deepEqual(own, [], 'Los formatos que dependen del idioma se piden a src/shared/formats.ts.');
});
