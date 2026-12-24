import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256Of } from '../instalador/cloudflared.ts';
import { changesOf, checkTag, describeInstaller } from '../instalador/publicacion.ts';

const changelog = ['# Cambios', '', '## Sin publicar', '', '- Lo próximo.', '', '## 1.2.0 - 2026-01-02', '', '### Agregado', '', '- Algo nuevo.', '', '## 1.1.0 - 2026-01-01', '', '- Lo primero.', ''];

test('las notas del release son solo los cambios de esa versión', () => {
  for (const eol of ['\n', '\r\n']) {
    const text = changelog.join(eol);
    assert.equal(changesOf('1.2.0', text), '### Agregado\n\n- Algo nuevo.');
    assert.equal(changesOf('1.1.0', text), '- Lo primero.');
  }
});

test('sin cambios anotados para la versión, no hay release', () => {
  assert.throws(() => changesOf('1.3.0', changelog.join('\n')), /no tiene la sección/);
  assert.throws(() => changesOf('1.2', changelog.join('\n')), /no tiene la sección/);
  assert.throws(() => changesOf('1.3.0', '## 1.3.0 - 2026-01-03\n\n## 1.2.0 - 2026-01-02\n\n- Algo.'), /está vacía/);
});

test('el tag tiene que ser el de la versión de package.json', () => {
  checkTag('v1.2.0', '1.2.0');
  for (const tag of ['1.2.0', 'v1.2.1', 'v1.2.0-beta']) assert.throws(() => checkTag(tag, '1.2.0'), /se esperaba v1\.2\.0/);
});

test('la suma publicada es la del instalador, en el archivo y en las notas', () => {
  const bytes = new TextEncoder().encode('el instalador');
  const { checksum, notes } = describeInstaller('Salas-Setup-1.2.0.exe', bytes, '- Algo nuevo.');
  assert.equal(checksum, `${sha256Of(bytes)}  Salas-Setup-1.2.0.exe\n`);
  assert.match(notes, /^- Algo nuevo\.\n/);
  assert.ok(notes.includes(sha256Of(bytes)));
});
