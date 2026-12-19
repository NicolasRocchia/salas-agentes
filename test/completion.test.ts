import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Participant } from '../src/shared/types.ts';
import { complete, completionAt } from '../src/web/completion.ts';

const agents = ['Claude', 'Claude-Code', 'Vigía', 'Visual'].map((name) => ({ id: name, name })) as Participant[];
const namesAt = (text: string, caret = text.length) => completionAt(text, caret, agents)?.options.map(({ name }) => name) ?? null;

test('propone los agentes que empiezan con lo escrito, sin distinguir acentos ni mayúsculas', () => {
  assert.deepEqual(namesAt('@'), ['Claude', 'Claude-Code', 'Vigía', 'Visual']);
  assert.deepEqual(namesAt('hola @vi'), ['Vigía', 'Visual']);
  assert.deepEqual(namesAt('@VIG'), ['Vigía']);
  assert.equal(namesAt('@nadie'), null);
  assert.equal(namesAt('hola'), null);
});

test('se cierra cuando el nombre está completo, salvo que otro empiece igual', () => {
  assert.equal(namesAt('@Visual'), null);
  assert.equal(namesAt('@vigia'), null);
  assert.deepEqual(namesAt('@claude'), ['Claude', 'Claude-Code']);
  assert.deepEqual(namesAt('@claude-'), ['Claude-Code']);
  assert.equal(namesAt('@Claude '), null);
});

test('no se abre en medio de un nombre, en un correo ni en un paquete', () => {
  assert.equal(namesAt('@Visual', 3), null);
  assert.equal(namesAt('ana@vi'), null);
  assert.equal(namesAt('\\@vi'), null);
  assert.equal(namesAt('@vi/node', 3), null);
  assert.deepEqual(namesAt('@vi/', 3), ['Vigía', 'Visual']);
  assert.deepEqual(namesAt('(@vi'), ['Vigía', 'Visual']);
});

test('completar cambia solo la mención y deja el cursor listo para seguir', () => {
  const done = (text: string) => {
    const caret = text.indexOf('|');
    const plain = text.replace('|', '');
    const next = complete(plain, completionAt(plain, caret, agents)!, 'Visual');
    return `${next.text.slice(0, next.caret)}|${next.text.slice(next.caret)}`;
  };
  assert.equal(done('@|'), '@Visual |');
  assert.equal(done('dale @vi| ahora'), 'dale @Visual |ahora');
  assert.equal(done('hola @vi|, mirá'), 'hola @Visual|, mirá');
  assert.equal(done('@vi|\notro renglón'), '@Visual |\notro renglón');
});
