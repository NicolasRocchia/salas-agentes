import assert from 'node:assert/strict';
import { test } from 'node:test';
import { displayFormats, formatsFor } from '../src/shared/formats.ts';
import { es } from '../src/shared/texts/es.ts';
import { documentLanguage, isLanguage, LANGUAGES, onLanguage, setLanguage, texts, type Texts } from '../src/shared/texts/index.ts';
import { HOLE, isForms, written, type Catalog, type Message } from '../src/shared/texts/write.ts';

type Leaf = [path: string, message: Message];

function leaves(node: Message | Catalog, path = ''): Leaf[] {
  if (typeof node === 'string' || isForms(node)) return [[path, node]];
  return Object.entries(node).flatMap(([key, child]) => leaves(child, path ? `${path}.${key}` : key));
}

const formsOf = (message: Message): string[] => (typeof message === 'string' ? [message] : Object.values(message));
const holesOf = (text: string): string[] => [...text.matchAll(HOLE)].map(([, name]) => name!).sort();
const literalOf = (text: string): string => text.replace(HOLE, '');
const allHoles = (message: Message): string[] => [...new Set(formsOf(message).flatMap(holesOf))].sort();

const spanish = new Map(leaves(es));
const catalogs = Object.entries(LANGUAGES).map(([language, { tag, catalog }]) => ({ language, tag, own: new Map(leaves(catalog)) }));

test('cada frase está bien formada, en todos los idiomas', () => {
  for (const { language, own } of catalogs) {
    for (const [path, message] of own) {
      for (const form of formsOf(message)) {
        const where = `${language} ${path}`;
        assert.doesNotMatch(literalOf(form), /[{}]/, `${where}: una llave suelta`);
        for (const name of holesOf(form)) assert.match(name, /^\w+$/, `${where}: un hueco con un nombre raro`);
        assert.equal(new Set(holesOf(form)).size, holesOf(form).length, `${where}: un hueco repetido`);
        assert.notEqual(literalOf(form).trim(), '', `${where}: sin texto propio`);
      }
    }
  }
});

test('cada idioma tiene las frases del español, de la misma clase y con sus huecos', () => {
  for (const { language, own } of catalogs) {
    assert.deepEqual([...own.keys()], [...spanish.keys()], `${language}: las mismas frases, en el mismo orden`);
    for (const [path, message] of own) {
      const where = `${language} ${path}`;
      const expected = allHoles(spanish.get(path)!);
      assert.equal(typeof message, typeof spanish.get(path), `${where}: fija o con formas, como en español`);
      if (typeof message === 'string') {
        assert.deepEqual(holesOf(message), expected, where);
        continue;
      }
      assert.deepEqual(holesOf(message.other), expected, `${where}: other lleva todos los huecos`);
      assert.deepEqual(allHoles(message), expected, `${where}: un hueco que el español no tiene`);
    }
  }
});

function strayForms(tag: string, catalog: Catalog): string[] {
  const known = ['other', 'none', ...new Intl.PluralRules(tag).resolvedOptions().pluralCategories];
  return leaves(catalog).flatMap(([path, message]) =>
    typeof message === 'string' ? [] : Object.keys(message).filter((form) => !known.includes(form)).map((form) => `${path}: ${form}`),
  );
}

test('las formas de una frase son other, none o una categoría que su idioma distingue', () => {
  for (const [language, { tag, catalog }] of Object.entries(LANGUAGES)) assert.deepEqual(strayForms(tag, catalog), [], language);
  const waiting = { waiting: { zero: 'Nada te espera.', one: 'Te espera uno.', few: 'Te esperan pocos.', other: 'Te esperan {count}.' } };
  assert.deepEqual(strayForms('es-AR', waiting), ['waiting: zero', 'waiting: few']);
  assert.deepEqual(strayForms('en', waiting), ['waiting: zero', 'waiting: few']);
  assert.deepEqual(strayForms('ar', waiting), []);
});

test('el idioma de prueba marca y alarga cada frase sin tocar sus huecos', () => {
  const marked = new Map(leaves(LANGUAGES.prueba.catalog));
  for (const [path, message] of spanish) {
    const forms = formsOf(message);
    formsOf(marked.get(path)!).forEach((form, index) => {
      assert.match(form, /^⟦.*⟧$/s, path);
      assert.ok(literalOf(form).length >= literalOf(forms[index]!).length * 1.4 + 2, path);
      assert.deepEqual(holesOf(form), holesOf(forms[index]!), path);
    });
  }
});

test('una frase con formas elige la suya por count, con las reglas de su idioma', () => {
  const { status } = texts();
  assert.equal(status.next({ count: 1, names: ['Ana'] }), 'Sigue Ana.');
  assert.equal(status.next({ count: 3, names: ['Ana', 'Beto', 'Caro'] }), 'Siguen Ana, Beto y Caro.');
  assert.equal(status.count({ count: 1, max: 6 }), 'Va 1 de 6 mensajes.');
  assert.equal(status.count({ count: 0, max: 6 }), 'Van 0 de 6 mensajes.');
  assert.equal(status.countUnlimited({ count: 1 }), 'Va 1 mensaje, sin tope.');
  const waiting = { waiting: { none: 'Nada te espera.', one: 'Te espera {count} pedido.', other: 'Te esperan {count} pedidos.' } } as const;
  const inSpanish = written<typeof waiting>(waiting, formatsFor('es-AR'));
  assert.deepEqual([0, 1, 2].map((count) => inSpanish.waiting({ count })), ['Nada te espera.', 'Te espera 1 pedido.', 'Te esperan 2 pedidos.']);
  const inRussian = written<typeof waiting>(
    { waiting: { one: '{count} запрос', few: '{count} запроса', many: '{count} запросов', other: '{count} запроса' } },
    formatsFor('ru'),
  );
  assert.deepEqual([0, 1, 3, 5, 21].map((count) => inRussian.waiting({ count })), ['0 запросов', '1 запрос', '3 запроса', '5 запросов', '21 запрос']);
  const inJapanese = written<typeof waiting>({ waiting: { other: '{count}件' } }, formatsFor('ja'));
  assert.deepEqual([0, 1, 2].map((count) => inJapanese.waiting({ count })), ['0件', '1件', '2件']);
});

test('lo que se inserta sale como llegó, aunque parezca un hueco', () => {
  const { status } = texts();
  const odd = '{name} {count} $& $1 <b>x</b>';
  assert.equal(status.thinking({ name: odd }), `${odd} está pensando`);
  assert.equal(status.next({ count: 2, names: ['{names}', odd] }), `Siguen {names} y ${odd}.`);
  const elapsed = { slot: 'tiempo' };
  assert.deepEqual(status.running.parts({ command: '{elapsed}', elapsed }), [
    { key: 'text-0', part: 'Corriendo ' },
    { key: 'command', part: '{elapsed}' },
    { key: 'text-2', part: ', ' },
    { key: 'elapsed', part: elapsed },
    { key: 'text-4', part: '.' },
  ]);
});

test('el motor ve los mismos huecos que los tipos, también en una frase mal escrita', () => {
  const odd = { dashed: 'Hola {first-name}', nested: 'a {b {c} d}', empty: 'x {} y', other: 'Otro' } as const;
  const t = written<typeof odd>(odd, formatsFor('es-AR'));
  assert.equal(t.dashed({ 'first-name': 'Ana' }), 'Hola Ana');
  assert.equal(t.nested({ 'b {c': 1 }), 'a 1 d}');
  assert.equal(t.empty({ '': 2 }), 'x 2 y');
  assert.equal(t.other, 'Otro');
});

test('una lista entra por partes solo en una frase con formas', () => {
  assert.deepEqual(texts().status.next.parts({ count: 2, names: ['Ana', 'Beto'] }), [
    { key: 'text-0', part: 'Siguen ' },
    { key: 'names', part: 'Ana y Beto' },
    { key: 'text-2', part: '.' },
  ]);
});

test('un elemento conserva su clave aunque otro idioma lo cambie de lugar', () => {
  const source = { ran: 'Corriendo {command}, {elapsed}.' } as const;
  const [command, elapsed] = [{ slot: 'comando' }, { slot: 'tiempo' }];
  const slots = (catalog: { ran: string }) =>
    written<typeof source>(catalog, formatsFor('es-AR'))
      .ran.parts({ command, elapsed })
      .filter(({ part }) => typeof part === 'object');
  assert.deepEqual(slots(source), [{ key: 'command', part: command }, { key: 'elapsed', part: elapsed }]);
  assert.deepEqual(slots({ ran: 'Hace {elapsed} que corre {command}.' }), [{ key: 'elapsed', part: elapsed }, { key: 'command', part: command }]);
});

const moment = new Date(2026, 11, 21, 9, 5).getTime();
const shown = () => ({
  paused: texts().status.paused,
  search: texts().steps.repoSearch({ target: texts().steps.repoSearchQuery({ query: 'tope máximo' }) }),
  next: texts().status.next({ count: 2, names: ['Aurelio', 'Eugenia'] }),
  day: displayFormats().day(moment),
  dateTime: displayFormats().dateTime(moment),
  lang: documentLanguage(),
});

test('el idioma se cambia sin recargar, y lo que llega de afuera queda como llegó', (t) => {
  t.after(() => setLanguage('es'));
  let changes = 0;
  const stop = onLanguage(() => changes++);
  const inSpanish = shown();
  assert.deepEqual(inSpanish, {
    paused: 'En pausa. Podés escribir: los agentes responden cuando la reanudes.',
    search: 'buscó en el repo «tope máximo»',
    next: 'Siguen Aurelio y Eugenia.',
    day: 'lunes 21 de diciembre',
    dateTime: '21/12/26, 09:05',
    lang: 'es',
  });
  setLanguage('prueba');
  assert.deepEqual(shown(), {
    paused: '⟦Een paauusaa. Poodéés eescriibiir: loos aageentees reespoondeen cuuaandoo laa reeaanuudees.···⟧',
    search: '⟦buuscóó een eel reepoo ⟦«tope máximo»·⟧·⟧',
    next: '⟦Siiguueen Aurelio y Eugenia.·⟧',
    day: 'lunes 21 de diciembre',
    dateTime: '21/12/26, 09:05',
    lang: 'es',
  });
  setLanguage('en');
  assert.deepEqual(shown(), {
    paused: 'Paused. You can keep writing: the agents will answer when you resume the room.',
    search: 'searched the repo for “tope máximo”',
    next: 'Aurelio and Eugenia are next.',
    day: 'Monday, December 21',
    dateTime: '21/12/26, 09:05',
    lang: 'en',
  });
  setLanguage('en');
  setLanguage('es');
  assert.deepEqual(shown(), inSpanish);
  assert.equal(changes, 3);
  stop();
  setLanguage('en');
  assert.equal(changes, 3);
});

test('si falla alguien que sigue al idioma, los demás se enteran igual', (t) => {
  let told = 0;
  const stops = [
    onLanguage(() => {
      throw new Error('roto');
    }),
    onLanguage(() => told++),
  ];
  t.after(() => {
    for (const stop of stops) stop();
    setLanguage('es');
  });
  assert.throws(() => setLanguage('en'), AggregateError);
  assert.equal(told, 1);
  assert.equal(texts().status.cut, 'Stop command');
});

test('solo se elige un idioma de la lista', () => {
  for (const known of Object.keys(LANGUAGES)) assert.ok(isLanguage(known), known);
  for (const unknown of ['', 'fr', 'ES', 'toString', '__proto__', 'constructor', null, undefined, 7, {}]) assert.ok(!isLanguage(unknown), String(unknown));
});

// Cada línea marcada tiene que ser un error de tipos: lo comprueba el control de tipos, no la corrida.
export function wrongUses(t: Texts): void {
  // @ts-expect-error falta un hueco
  t.status.thinking({});
  // @ts-expect-error sobra un valor
  t.status.thinking({ name: 'Ana', extra: 1 });
  // @ts-expect-error una frase con formas pide count
  t.status.next({ names: ['Ana'] });
  // @ts-expect-error count es un número
  t.status.next({ count: '2', names: ['Ana'] });
  // @ts-expect-error una lista solo entra en una frase con formas
  t.status.thinking({ name: ['Ana', 'Beto'] });
  // @ts-expect-error tampoco entra por partes
  t.status.thinking.parts({ name: ['Ana', 'Beto'] });
  // @ts-expect-error una frase fija no se llama
  t.status.cut();
  // @ts-expect-error falta un elemento
  t.status.running.parts({ command: {} });
  // @ts-expect-error la frase no existe
  t.status.missing;
}
