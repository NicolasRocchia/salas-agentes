import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { refusal, refusals, relayed, RequestError } from '../src/server/errors.ts';
import { isModelName } from '../src/shared/adapters.ts';
import { formatsFor } from '../src/shared/formats.ts';
import { errors as englishErrors } from '../src/shared/texts/errors/en.ts';
import { errors as spanishErrors, holes as spanishHoles } from '../src/shared/texts/errors/es.ts';
import type { HoleKinds, Kind } from '../src/shared/texts/errors/kinds.ts';
import { currentLanguage, INSTALLABLE, setLanguage, textsOf } from '../src/shared/texts/index.ts';
import { holesOf, written, type Shape } from '../src/shared/texts/write.ts';
import { describeProblem, describer } from '../src/web/problems.ts';

const phrases = {
  gone: 'No existe esa sala.',
  busy: 'Ya hay una corrida en curso en la sala {room}.',
  in_file: '{path}: {problem}',
  too_many: { one: 'Hasta {count} imagen por mensaje.', other: 'Hasta {count} imágenes por mensaje.' },
  missing: { one: 'Falta la respuesta de {names}.', other: 'Faltan las respuestas de {names}.' },
  raised: 'El tope pasó de {from} a {to}.',
  followed: '{problem} Sigue {next}.',
  odd_hole: 'Hueco raro: {__proto__}.',
  open: 'está abierto en otro programa',
  failed: { one: 'Falló un archivo: {files}.', other: 'Fallaron {count} archivos: {files}.' },
} as const;
const kinds = {
  in_file: { problem: 'problem' },
  missing: { names: 'list' },
  raised: { from: 'number', to: 'number' },
  followed: { problem: 'problem' },
  failed: { files: 'problems' },
} as const satisfies HoleKinds<typeof phrases>;

const english: Shape<typeof phrases> = {
  gone: 'That room does not exist.',
  busy: 'A run is already in progress in the room {room}.',
  in_file: '{path}: {problem}',
  too_many: { one: 'Up to {count} image per message.', other: 'Up to {count} images per message.' },
  missing: { one: 'The answer from {names} is missing.', other: 'The answers from {names} are missing.' },
  raised: 'The cap went from {from} to {to}.',
  followed: '{problem} Next comes {next}.',
  odd_hole: 'Odd hole: {__proto__}.',
  open: 'it is open in another program',
  failed: { one: 'One file failed: {files}.', other: '{count} files failed: {files}.' },
};
const inSpanish = written<typeof phrases>(phrases, formatsFor('es-AR'));
const inEnglish = written<typeof phrases>(english, formatsFor('en'));
const refuse = refusals<typeof phrases, typeof kinds>(phrases, () => (currentLanguage() === 'en' ? inEnglish : inSpanish));
const describe = describer(phrases, kinds);
const sent = (problem: object) => JSON.parse(JSON.stringify(problem));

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
  const told = relayed(502, 'Esa sala no recibe a nadie más.');
  assert.ok(told instanceof RequestError);
  assert.deepEqual([told.statusCode, told.code, told.values, told.problem], [502, undefined, undefined, { message: 'Esa sala no recibe a nadie más.' }]);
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

test('un error que lleva una lista de otros los escribe separados por punto y coma y los manda enteros', () => {
  const open = refuse(409, 'in_file', { path: 'a.ts', problem: refuse(409, 'open') });
  const busy = refuse(409, 'in_file', { path: 'src/b.ts', problem: refuse(409, 'busy', { room: 'Plan' }) });
  const files: readonly RequestError[] = [open, busy, refuse(404, 'gone')];
  const outer = refuse(409, 'failed', { count: 3, files });
  assert.deepEqual(outer.problem, {
    message: 'Fallaron 3 archivos: a.ts: está abierto en otro programa; src/b.ts: Ya hay una corrida en curso en la sala Plan.; No existe esa sala..',
    code: 'failed',
    values: { count: 3, files: [open.problem, busy.problem, { message: 'No existe esa sala.', code: 'gone' }] },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(outer.problem)), outer.problem);
  assert.equal(refuse(409, 'failed', { count: 1, files: [open] }).message, 'Falló un archivo: a.ts: está abierto en otro programa.');
  assert.deepEqual(refuse(409, 'missing', { names: [], count: 0 }).problem, { message: 'Faltan las respuestas de .', code: 'missing', values: { names: [], count: 0 } });
});

test('el mensaje de un error sale en el idioma que tiene la instalación al rechazar, y después no cambia', (t) => {
  t.after(() => setLanguage('es'));
  const before = [refusal(500, 'internal'), refuse(409, 'missing', { names: ['Ana', 'Beto'], count: 2 })];
  setLanguage('en');
  assert.deepEqual(before.map(({ message }) => message), ['Error interno del servidor.', 'Faltan las respuestas de Ana y Beto.']);
  assert.equal(refusal(500, 'internal').message, 'Internal server error.');
  assert.equal(refuse(409, 'missing', { names: ['Ana', 'Beto'], count: 2 }).message, 'The answers from Ana and Beto are missing.');
  assert.equal(refuse(409, 'in_file', { path: 'a.ts', problem: before[0]! }).message, 'a.ts: Error interno del servidor.');
  assert.equal(refusal(413, 'image_side_too_long', { width: 8001, height: 2, count: 8000 }).message, 'The image is 8001×2: the maximum is 8000 pixels per side.');
  assert.equal(refusal(415, 'image_mismatch', { actual: 'image/png', declared: 'image/gif' }).message, 'The image is image/png, not image/gif.');
  setLanguage('es');
  assert.equal(refusal(500, 'internal').message, 'Error interno del servidor.');
});

test('en cada idioma, el servidor escribe cada rechazo como lo muestra la pantalla en ese idioma, lo mande la instalación que lo mande', (t) => {
  t.after(() => setLanguage('es'));
  const refuseAny = refusal as unknown as (status: number, code: string, values: object) => RequestError;
  const kinds: { readonly [code: string]: { readonly [hole: string]: Kind } | undefined } = spanishHoles;
  const codes = Object.keys(spanishErrors) as (keyof typeof spanishErrors)[];
  const given = (code: keyof typeof spanishErrors, count: number) =>
    Object.fromEntries(
      holesOf(spanishErrors[code]).map((name, index) => {
        const muted = refusal(409, 'agent_muted', { name: `Ana de ${name}` });
        const filled = { text: `«${name}»`, number: 100 + index, list: ['Ana', 'Beto'].slice(0, count), problem: muted, problems: [muted, refusal(404, 'room_missing')].slice(0, count) };
        return [name, name === 'count' ? count : filled[kinds[code]?.[name] ?? 'text']];
      }),
    );
  const sentAs = (value: unknown): unknown => (value instanceof RequestError ? value.problem : Array.isArray(value) ? value.map(sentAs) : value);
  for (const count of [1, 2]) {
    const refused = INSTALLABLE.map((language) => {
      setLanguage(language);
      const each = codes.map((code) => {
        const values = given(code, count);
        const made = refuseAny(409, code, values);
        const names = Object.keys(values);
        assert.deepEqual(made.values, names.length > 0 ? Object.fromEntries(names.map((name) => [name, sentAs(values[name])])) : undefined, `${code} en ${language}`);
        return made;
      });
      return { language, each };
    });
    for (const [index, code] of codes.entries()) {
      for (const from of refused) {
        for (const to of refused) {
          const shown = describeProblem(textsOf(to.language).errors, sent(from.each[index]!.problem));
          assert.equal(shown, to.each[index]!.message, `${code}, de una instalación en ${from.language} a una pantalla en ${to.language}`);
        }
      }
    }
  }
});

test('la pantalla escribe el error en su idioma con el código y los valores que llegaron', () => {
  const inner = refuse(409, 'busy', { room: 'Plan {count}' });
  const opened = (path: string) => refuse(409, 'in_file', { path, problem: refuse(409, 'open') });
  for (const [refused, spanish, translated] of [
    [refuse(404, 'gone'), 'No existe esa sala.', 'That room does not exist.'],
    [inner, 'Ya hay una corrida en curso en la sala Plan {count}.', 'A run is already in progress in the room Plan {count}.'],
    [refuse(400, 'too_many', { count: 1 }), 'Hasta 1 imagen por mensaje.', 'Up to 1 image per message.'],
    [refuse(400, 'too_many', { count: 4 }), 'Hasta 4 imágenes por mensaje.', 'Up to 4 images per message.'],
    [refuse(409, 'missing', { names: ['Ana'], count: 1 }), 'Falta la respuesta de Ana.', 'The answer from Ana is missing.'],
    [refuse(409, 'missing', { names: ['Ana', 'Beto', 'Caro'], count: 3 }), 'Faltan las respuestas de Ana, Beto y Caro.', 'The answers from Ana, Beto, and Caro are missing.'],
    [refuse(409, 'raised', { from: 6, to: 12 }), 'El tope pasó de 6 a 12.', 'The cap went from 6 to 12.'],
    [refuse(409, 'odd_hole', { ['__proto__']: 'Plan' }), 'Hueco raro: Plan.', 'Odd hole: Plan.'],
    [refuse(409, 'in_file', { path: 'src/a.ts', problem: inner }), 'src/a.ts: Ya hay una corrida en curso en la sala Plan {count}.', 'src/a.ts: A run is already in progress in the room Plan {count}.'],
    [refuse(409, 'failed', { count: 1, files: [opened('a.ts')] }), 'Falló un archivo: a.ts: está abierto en otro programa.', 'One file failed: a.ts: it is open in another program.'],
    [
      refuse(409, 'failed', { count: 4, files: ['a.ts', 'b.ts', 'c.ts', 'd.ts'].map(opened) }),
      `Fallaron 4 archivos: ${['a.ts', 'b.ts', 'c.ts', 'd.ts'].map((path) => `${path}: está abierto en otro programa`).join('; ')}.`,
      `4 files failed: ${['a.ts', 'b.ts', 'c.ts', 'd.ts'].map((path) => `${path}: it is open in another program`).join('; ')}.`,
    ],
  ] as const) {
    assert.equal(refused.message, spanish);
    assert.equal(describe(inSpanish, sent(refused.problem)), spanish);
    assert.equal(describe(inEnglish, sent(refused.problem)), translated);
  }
  const extra = { ...sent(inner.problem), values: { room: 'Plan', later: ['un hueco que esta versión no conoce'] } };
  assert.equal(describe(inEnglish, extra), 'A run is already in progress in the room Plan.');
});

test('si algo de lo que llegó no encaja, a cualquier altura, la pantalla muestra el mensaje entero de afuera', () => {
  const inFile = (problem: unknown) => ({ message: 'respaldo', code: 'in_file', values: { path: 'a', problem } });
  const deep = (levels: number): object => (levels === 1 ? refuse(404, 'gone').problem : { message: 'respaldo', code: 'in_file', values: { path: String(levels), problem: deep(levels - 1) } });
  assert.equal(describe(inEnglish, sent(deep(3))), '3: 2: That room does not exist.');
  const failed = (files: unknown, count: unknown = 2) => ({ message: 'respaldo', code: 'failed', values: { count, files } });
  const fine = sent(deep(2));
  assert.equal(describe(inEnglish, failed([fine, fine])), '2 files failed: 2: That room does not exist.; 2: That room does not exist..');
  for (const broken of [
    { message: 'respaldo' },
    { message: 'respaldo', code: 'nope', values: {} },
    { message: 'respaldo', code: 'constructor', values: {} },
    { message: 'respaldo', code: 'toString', values: {} },
    { message: 'respaldo', code: '__proto__', values: {} },
    { message: 'respaldo', code: null },
    { message: 'respaldo', code: 7, values: {} },
    { message: 'respaldo', code: true },
    { message: 'respaldo', code: ['gone'] },
    { message: 'respaldo', code: { toString: null } },
    { message: 'respaldo', code: { toString: () => 'gone' } },
    { message: 'respaldo', code: 'busy' },
    { message: 'respaldo', code: 'busy', values: null },
    { message: 'respaldo', code: 'busy', values: 'Plan' },
    { message: 'respaldo', code: 'busy', values: ['Plan'] },
    { message: 'respaldo', code: 'busy', values: {} },
    { message: 'respaldo', code: 'busy', values: { room: null } },
    { message: 'respaldo', code: 'busy', values: { room: 7 } },
    { message: 'respaldo', code: 'busy', values: { room: ['a', 'b'] } },
    { message: 'respaldo', code: 'busy', values: { room: { message: 'adentro' } } },
    { message: 'respaldo', code: 'too_many', values: {} },
    { message: 'respaldo', code: 'too_many', values: { count: '4' } },
    { message: 'respaldo', code: 'too_many', values: { count: Number.NaN } },
    { message: 'respaldo', code: 'raised', values: { from: 6, to: Number.POSITIVE_INFINITY } },
    { message: 'respaldo', code: 'raised', values: { from: '6', to: 12 } },
    { message: 'respaldo', code: 'missing', values: { names: ['Ana'] } },
    { message: 'respaldo', code: 'missing', values: { names: 'Ana', count: 1 } },
    { message: 'respaldo', code: 'missing', values: { names: ['Ana', 3], count: 2 } },
    { message: 'respaldo', code: 'missing', values: { names: [['Ana']], count: 1 } },
    { message: 'respaldo', code: 'in_file', values: { path: 'a' } },
    { message: 'respaldo', code: 'odd_hole', values: {} },
    inFile('ya escrito'),
    inFile({ message: 'adentro' }),
    inFile({ message: 'adentro', code: 'nope' }),
    inFile({ message: 'adentro', code: 'busy', values: { room: 7 } }),
    inFile({ message: 7, code: 'gone' }),
    inFile({ message: 'adentro', code: ['gone'] }),
    inFile({ message: 'adentro', code: { toString: null } }),
    deep(4),
    inFile([refuse(404, 'gone').problem]),
    { message: 'respaldo', code: 'failed', values: { files: [fine] } },
    failed([fine], '1'),
    failed(fine),
    failed('ya escrito'),
    failed({ 0: fine, length: 1 }),
    failed([fine, 'ya escrito', fine]),
    failed([fine, { message: 'adentro', code: 'nope' }, fine]),
    failed([fine, { message: 'adentro' }]),
    failed([[fine]]),
    failed([fine, deep(3)]),
  ]) {
    assert.equal(describe(inEnglish, broken as never), 'respaldo', JSON.stringify(broken));
  }
});

test('un error con más valores o más texto que el tope sale con el mensaje de afuera, sin llegar a escribirse', () => {
  const CHARS = 500_000;
  const watched = () => {
    let calls = 0;
    const counting = ([code, phrase]: [string, unknown]) =>
      [code, typeof phrase === 'function' ? (values: object) => (calls++, (phrase as (values: object) => string)(values)) : phrase] as const;
    return { said: Object.fromEntries(Object.entries(inEnglish).map(counting)), calls: () => calls };
  };
  const long = (chars: number) => 'x'.repeat(chars);
  const named = (count: number) => ({ message: 'adentro', code: 'missing', values: { names: Array.from({ length: count }, () => 'A'), count } });
  const busy = (room: string) => ({ message: 'adentro', code: 'busy', values: { room } });
  const raised = (from: number, to: number) => ({ message: 'adentro', code: 'raised', values: { from, to } });
  const inFile = (path: string, problem: object) => ({ message: 'adentro', code: 'in_file', values: { path, problem } });
  const failed = (files: object[]) => ({ message: 'adentro', code: 'failed', values: { count: files.length, files } });
  const gone = { message: 'adentro', code: 'gone' };
  const gones = (count: number) => Array.from({ length: count }, () => gone);

  for (const [fits, over] of [
    [named(1999), named(2000)],
    [inFile('a', named(1997)), inFile('a', named(1998))],
    [inFile('a', inFile('b', named(1995))), inFile('a', inFile('b', named(1996)))],
    [failed([named(1997)]), failed([named(1998)])],
    [failed([busy('Plan'), named(1995)]), failed([busy('Plan'), named(1996)])],
    [failed(gones(1999)), failed(gones(2000))],
    [busy(long(CHARS)), busy(long(CHARS + 1))],
    [{ ...named(1), values: { names: [long(CHARS - 1)], count: 1 } }, { ...named(1), values: { names: [long(CHARS)], count: 1 } }],
    [inFile(long(CHARS - 40_000), busy(long(40_000))), inFile(long(CHARS - 40_000), busy(long(40_001)))],
    [inFile(long(CHARS - 2), raised(1, 2)), inFile(long(CHARS - 2), raised(1, 22))],
    [inFile(long(CHARS - 2), raised(1, 2)), inFile(long(CHARS - 2), raised(11, 2))],
    [failed([busy(long(CHARS - 1))]), failed([busy(long(CHARS))])],
    [failed([busy('Plan'), busy(long(CHARS - 5))]), failed([busy('Plan'), busy(long(CHARS - 4))])],
  ] as const) {
    const inside = watched();
    const text = describe(inside.said, { ...fits, message: 'respaldo' });
    assert.notEqual(text, 'respaldo');
    assert.equal(text, describe(inEnglish, fits));
    assert.ok(inside.calls() > 0);
    const outside = watched();
    assert.equal(describe(outside.said, { ...over, message: 'respaldo' }), 'respaldo');
    assert.equal(outside.calls(), 0);
  }

  const late = watched();
  assert.equal(describe(late.said, { message: 'respaldo', code: 'followed', values: { problem: busy('Plan'), next: long(CHARS + 1) } }), 'respaldo');
  assert.equal(late.calls(), 0);
  assert.equal(
    describe(inEnglish, { message: 'respaldo', code: 'followed', values: { problem: busy('Plan'), next: 'otra' } }),
    'A run is already in progress in the room Plan. Next comes otra.',
  );

  const unread = { later: Array.from({ length: 5000 }, () => long(100)) };
  assert.equal(describe(inEnglish, { ...busy('Plan'), values: { room: 'Plan', ...unread } }), 'A run is already in progress in the room Plan.');
  assert.equal(describe(inEnglish, inFile('a', { ...gone, message: long(200_000), ...unread })), 'a: That room does not exist.');
  assert.equal(describe(inEnglish, inFile(long(CHARS), gone)), `${long(CHARS)}: That room does not exist.`);
});

test('cada error de Salas se escribe en el idioma de la pantalla, también en el de prueba y aunque la instalación que lo manda esté en otro', () => {
  let screen = textsOf('es').errors;
  const internal = sent(refusal(500, 'internal').problem);
  assert.equal(describeProblem(screen, internal), 'Error interno del servidor.');
  screen = textsOf('en').errors;
  assert.equal(describeProblem(screen, internal), 'Internal server error.');
  assert.equal(describeProblem(screen, sent(refusal(409, 'client_id_reused').problem)), 'That client_id was already used with another message.');
  assert.equal(describeProblem(screen, { message: 'Sin código, queda como llegó.' }), 'Sin código, queda como llegó.');
  const missing = sent(refusal(404, 'room_not_found', { rooms: '\n- Plan (un-id)' }).problem);
  assert.equal(describeProblem(screen, missing), "That room doesn't exist.\nAvailable rooms:\n- Plan (un-id)");
  assert.equal(describeProblem(screen, { ...missing, values: {} }), 'No existe esa sala.\nSalas disponibles:\n- Plan (un-id)');
  const long = sent(refusal(413, 'image_side_too_long', { width: 8001, height: 2, count: 8000 }).problem);
  assert.equal(describeProblem(screen, long), 'The image is 8001×2: the maximum is 8000 pixels per side.');
  assert.equal(describeProblem(screen, { ...long, values: { ...long.values, width: '8001' } }), 'La imagen mide 8001×2: el máximo es 8000 píxeles por lado.');
  assert.equal(describeProblem(screen, sent(refusal(400, 'too_many_images', { count: 1 }).problem)), 'Up to 1 image per message.');
  const mismatch = sent(refusal(415, 'image_mismatch', { actual: 'image/png', declared: '{count} $& <b>' }).problem);
  assert.equal(describeProblem(screen, mismatch), 'The image is image/png, not {count} $& <b>.');
  assert.equal(describeProblem(screen, sent(refusal(404, 'turn_not_retryable').problem)), "That turn can't be retried.");
  assert.equal(describeProblem(screen, sent(refusal(409, 'agent_muted', { name: 'Ana' }).problem)), 'Ana is muted.');
  assert.equal(describeProblem(screen, sent(refusal(409, 'room_stopped').problem)), 'The room is stopped. Write a message so the agents can keep going.');
  assert.equal(
    describeProblem(screen, sent(refusal(409, 'room_at_limit').problem)),
    'The room reached the cap. Write a message, or raise or remove the cap in the rules.',
  );
  assert.equal(
    describeProblem(screen, sent(refusal(409, 'blind_round_over', { name: 'Ana' }).problem)),
    'The blind round is over. Mention Ana and it will answer after seeing the other replies.',
  );
  assert.equal(describeProblem(screen, sent(refusal(409, 'not_in_metasala').problem)), "This room isn't joined to a table.");
  assert.equal(
    describeProblem(screen, sent(refusal(409, 'raise_not_open').problem)),
    'That proposal is no longer pending: it was sent or discarded.',
  );
  assert.equal(describeProblem(screen, sent(refusal(400, 'raise_empty').problem)), 'Write something to send to the table.');
  assert.equal(
    describeProblem(screen, sent(refusal(400, 'raise_too_long', { count: 20_000 }).problem)),
    'A message to the table can be up to 20000 characters.',
  );
  assert.equal(describeProblem(screen, sent(refusal(404, 'room_missing').problem)), "That room doesn't exist.");
  const onScreen = (problem: object) => describeProblem(screen, sent(problem));
  assert.equal(
    onScreen(refusal(409, 'room_externals_full', { count: 10 }).problem),
    'The room already has 10 agents connected on their own. The person can remove one.',
  );
  assert.equal(onScreen(refusal(409, 'post_paused').problem), "The room is paused: the message wasn't posted. You can keep reading.");
  assert.equal(onScreen(refusal(409, 'post_muted').problem), "You're muted in this room: the message wasn't posted. You can keep reading.");
  assert.equal(onScreen(refusal(409, 'post_stopped').problem), "The room is stopped until the person writes: the message wasn't posted. You can keep reading.");
  assert.equal(onScreen(refusal(409, 'post_blind').problem), "A blind round is in progress: the message wasn't posted. You can keep reading.");
  assert.equal(
    onScreen(refusal(409, 'post_not_called').problem),
    "The message wasn't posted: no one has given you the floor since the person last wrote. Wait until you're mentioned. You can keep reading.",
  );
  assert.equal(
    onScreen(refusal(409, 'post_limit').problem),
    "The agents reached the round's cap and the room is waiting for the person: the message wasn't posted. You can keep reading.",
  );
  assert.equal(onScreen(refusal(409, 'metasala_already').problem), 'This room is already joined to a table. To switch tables, leave the current one first.');
  assert.equal(
    onScreen(refusal(409, 'metasala_convener_present').problem),
    "That room is already joined to a table. To switch tables, remove the table's participant first.",
  );
  assert.equal(onScreen(refusal(409, 'metasala_joining').problem), 'This room is already joining a table. Wait for it to finish.');
  assert.equal(onScreen(refusal(409, 'metasala_left_meanwhile').problem), "The room left the table while it was connecting. It didn't rejoin.");
  assert.equal(
    onScreen(refusal(409, 'metasala_old_link').problem),
    'This room joined the table with an earlier version of Salas. Leave the table and join again with the code.',
  );
  assert.equal(onScreen(refusal(409, 'metasala_host_only').problem), 'Only the room that created the table can do that.');
  assert.equal(onScreen(refusal(404, 'metasala_voice_missing').problem), "That room isn't at this table.");
  assert.equal(
    onScreen(refusal(409, 'metasala_outlet_opening').problem),
    'Access to this table from the internet is still being set up. Try again in a few seconds.',
  );
  assert.equal(onScreen(refusal(400, 'metasala_code_invalid').problem), "That invitation code isn't valid. Copy all of it, just as you were given it.");
  assert.equal(
    onScreen(refusal(400, 'metasala_code_version').problem),
    'That code was generated by another version of Salas. Both PCs need to have the same one: update them and ask for a new code.',
  );
  assert.equal(
    onScreen(refusal(409, 'metasala_code_other_voice').problem),
    'That code belongs to another room at the table. If this room was removed and invited again, leave the table and join again with that code.',
  );
  const unreachable = refusal(502, 'metasala_unreachable');
  const expired = refusal(502, 'metasala_invitation_expired');
  const said = relayed(502, 'Esa sala no recibe a nadie más.');
  assert.equal(onScreen(unreachable.problem), "Couldn't reach the PC that hosts the table. It may be turned off, or its address may have changed.");
  assert.equal(onScreen(expired.problem), 'The invitation is no longer valid. Ask whoever created the table for a new one.');
  assert.equal(
    onScreen(refusal(409, 'metasala_join_unreachable', { reason: unreachable }).problem),
    "Couldn't join the table. Couldn't reach the PC that hosts the table. It may be turned off, or its address may have changed. If the code was just created, try again in a minute.",
  );
  assert.equal(
    onScreen(refusal(409, 'metasala_join_failed', { reason: expired }).problem),
    "Couldn't join the table. The invitation is no longer valid. Ask whoever created the table for a new one.",
  );
  assert.equal(onScreen(refusal(409, 'metasala_join_failed', { reason: said }).problem), 'No se pudo entrar a la mesa. Esa sala no recibe a nadie más.');
  assert.equal(
    onScreen(refusal(409, 'metasala_join_unreachable', { reason: said }).problem),
    'No se pudo entrar a la mesa. Esa sala no recibe a nadie más. Si el código es de recién, probá de nuevo en un minuto.',
  );
  assert.equal(onScreen(refusal(503, 'metasala_connecting').problem), 'Connecting…');
  assert.equal(onScreen(refusal(502, 'metasala_busy').problem), 'The table is getting too many requests. Retrying.');
  assert.equal(onScreen(refusal(502, 'metasala_answered_status', { status: 500 }).problem), 'The table responded with 500.');
  assert.equal(onScreen({ ...refusal(502, 'metasala_answered_status', { status: 500 }).problem, values: { status: '500' } }), 'La mesa respondió 500.');
  assert.equal(onScreen(refusal(502, 'metasala_too_much_data').problem), 'The table responded with more data than is allowed.');
  assert.equal(onScreen(refusal(502, 'metasala_unreadable').problem), "The table responded with something this version of Salas doesn't understand.");
  assert.equal(onScreen(refusal(502, 'metasala_refused').problem), 'The table refused the request.');
  assert.equal(onScreen(refusal(502, 'metasala_other_version').problem), 'The PC that hosts the table has another version of Salas. Both need to have the same one.');
  assert.equal(onScreen(refusal(502, 'metasala_other_identity').problem), 'The table responded as another room. Ask whoever created it for a new code.');
  assert.equal(
    onScreen(refusal(409, 'metasala_lower_waiting', { reason: refusal(409, 'post_stopped') }).problem),
    "Messages from the table are waiting. The room is stopped until the person writes: the message wasn't posted. You can keep reading.",
  );
  assert.equal(onScreen(refusal(409, 'metasala_lower_waiting', { reason: said }).problem), 'Lo que baja está esperando: Esa sala no recibe a nadie más.');
  assert.equal(
    onScreen(refusal(409, 'metasala_outlet_missing').problem),
    "Couldn't find cloudflared, the program that makes the table reachable from the internet. If you installed Salas, install it again. If you run it from the source code, install cloudflared.",
  );
  assert.equal(onScreen(refusal(409, 'metasala_outlet_failed', { detail: 'spawn EACCES' }).problem), "Couldn't make the table reachable from the internet: spawn EACCES");
  assert.equal(onScreen(refusal(409, 'metasala_outlet_cut').problem), 'The table stopped being reachable from the internet. Retrying.');
  assert.equal(onScreen(refusal(409, 'metasala_door_failed', { detail: 'sin túnel' }).problem), "Couldn't open the entrance for other rooms: sin túnel");
  const path = 'C:\\Programas\\claude.exe';
  assert.equal(
    onScreen(refusal(409, 'program_not_found', { program: 'Claude Code', command: 'claude' }).problem),
    'Claude Code was not found. Install it and check that "claude" works in a terminal.',
  );
  assert.equal(onScreen(refusal(409, 'program_no_version', { program: 'Codex CLI', path }).problem), `Codex CLI was found at ${path}, but it didn't respond to --version.`);
  assert.equal(
    onScreen(refusal(409, 'program_version_unreadable', { program: 'Codex CLI', path, output: '{x} $& "y"\nz' }).problem),
    `Codex CLI was found at ${path}, but its version could not be read: "{x} $& "y"\nz".`,
  );
  assert.equal(
    onScreen(refusal(409, 'claude_code_outdated', { minimum: '2.1.259', version: '2.0.14', path }).problem),
    `Claude Code 2.1.259 or later is required, and version 2.0.14 was found at ${path}. Run "claude update" or, if you installed it with WinGet, "winget upgrade Anthropic.ClaudeCode".`,
  );
  assert.equal(
    onScreen(refusal(409, 'codex_outdated', { minimum: '0.153.4', version: '0.120.0', path }).problem),
    `Codex CLI 0.153.4 or later is required, and version 0.120.0 was found at ${path}. Run "codex update".`,
  );
  assert.equal(onScreen(refusal(409, 'agent_kind_unavailable').problem), "That kind of agent isn't available.");
  assert.equal(onScreen(refusal(400, 'name_invalid', { count: 32 }).problem), 'A name can have up to 32 letters, numbers, hyphens or underscores, with no spaces.');
  assert.equal(onScreen(refusal(409, 'agent_name_other_kind', { name: 'José' }).problem), '"José" already exists and is a different kind of agent. Choose another name.');
  assert.equal(onScreen(refusal(409, 'name_taken', { name: 'José' }).problem), 'There is already a participant named "José". Choose another name.');
  assert.equal(
    onScreen(refusal(400, 'model_invalid', { count: 80 }).problem),
    "That model name isn't valid: use up to 80 characters (letters a to z, numbers, and . _ : / [ ] -), starting with a letter or a number.",
  );
  assert.equal(onScreen(refusal(400, 'chat_id_invalid').problem), 'Invalid identifier.');
  assert.equal(onScreen(refusal(400, 'chat_invitation_invalid').problem), 'Invalid invitation.');
  assert.equal(onScreen(refusal(409, 'chat_attempt_other').problem), 'That attempt belongs to another chat.');
  assert.equal(onScreen(refusal(429, 'chat_openings_full').problem), 'There are too many recent attempts to open a chat. Wait a moment.');
  assert.equal(onScreen(refusal(409, 'chat_windows_only').problem), 'Opening a chat this way is only available on Windows.');
  assert.equal(onScreen(refusal(409, 'chat_program_missing').problem), 'The program was not found. Install it and try again.');
  assert.equal(
    onScreen(refusal(409, 'chat_unconfirmed').problem),
    "Salas couldn't confirm that it opened. Check whether the terminal is already there. If not, close this window and try again.",
  );
  assert.equal(onScreen(refusal(409, 'invitation_other_room').problem), 'That attempt belongs to another room.');
  assert.equal(onScreen(refusal(429, 'invitations_full').problem), 'There are too many recent invitations. Wait a moment.');
  assert.equal(onScreen(refusal(404, 'invitation_unavailable').problem), 'The invitation is no longer available. Create another.');
  assert.equal(onScreen(refusal(409, 'invitation_needs_code').problem), 'This attempt has an invitation. Include its code when opening the window.');
  assert.equal(onScreen(refusal(409, 'invitation_other_attempt').problem), 'The invitation belongs to another attempt.');
  assert.equal(onScreen(refusal(409, 'invitation_used_opening').problem), 'The invitation has already been used. Check its status before opening another window.');
  assert.equal(
    onScreen(refusal(409, 'invitation_used').problem),
    "The invitation has already been used. The key can't be recovered: remove the disconnected agent and invite again.",
  );
  assert.equal(onScreen(refusal(404, 'invitation_missing').problem), "The invitation doesn't exist for this room or is no longer available. Ask for another.");
  assert.equal(onScreen(refusal(410, 'invitation_expired').problem), 'The invitation expired. Create another with a new attempt.');
  const program = 'Claude Code';
  assert.equal(onScreen(refusal(409, 'connection_program_missing', { program }).problem), "Claude Code isn't installed on this PC.");
  assert.equal(onScreen(refusal(409, 'connection_unreadable', { program }).problem), "Salas couldn't check Claude Code's configuration. Nothing was changed.");
  assert.equal(onScreen(refusal(409, 'connection_other_same_name', { program }).problem), "Claude Code already has another connection with that name. Salas doesn't replace it.");
  assert.equal(onScreen(refusal(409, 'connection_changed').problem), 'The connection changed while you were looking at this. Check it again.');
  assert.equal(
    onScreen(refusal(409, 'connection_changed_untouched', { program }).problem),
    "Claude Code's connection changed while you were looking at this. Nothing was changed.",
  );
  assert.equal(onScreen(refusal(409, 'connection_not_ours', { program }).problem), "Claude Code's connection isn't the one Salas writes. Nothing was removed.");
  assert.equal(onScreen(refusal(409, 'connection_not_applied', { program: 'Codex' }).problem), "Codex didn't apply the change.");
  assert.equal(onScreen(refusal(409, 'connection_closing').problem), 'Salas is closing. Nothing was changed.');
  assert.equal(onScreen(refusal(409, 'connection_update_not_applied', { program }).problem), "Claude Code didn't apply the change. The connection is as it was.");
  assert.equal(onScreen(refusal(409, 'connection_lost', { program }).problem), 'Claude Code was left without its connection to Salas. Click Connect to add it.');
  assert.equal(
    onScreen(refusal(409, 'connection_changed_midway', { program }).problem),
    "Claude Code's connection changed in the middle of the update. Salas didn't touch the new one: check it.",
  );
  assert.equal(
    onScreen(refusal(409, 'connection_recheck_failed', { program }).problem),
    "Salas couldn't check Claude Code's configuration again. It may have been left without its connection to Salas.",
  );
  assert.equal(onScreen({ ...refusal(409, 'connection_lost', { program }).problem, values: { program: 7 } }), 'Claude Code quedó sin la conexión a Salas. Tocá Conectar para agregarla.');
  assert.equal(
    onScreen({ ...refusal(409, 'claude_code_outdated', { minimum: '2.1.259', version: '2.0.14', path }).problem, values: { minimum: '2.1.259', version: 2, path } }),
    `Hace falta Claude Code 2.1.259 o posterior y encontré la 2.0.14 en ${path}. Corré "claude update" o, si lo instalaste con WinGet, "winget upgrade Anthropic.ClaudeCode".`,
  );
  const moved = refusal(409, 'document_changed', { version: 4 }).problem;
  assert.equal(onScreen(moved), 'The document changed: it is now version 4. Nothing was saved.');
  assert.equal(onScreen({ ...moved, values: { version: '4' } }), 'El documento cambió: ahora es la versión 4. No se guardó nada.');
  assert.equal(onScreen(refusal(404, 'document_version_missing').problem), "That version doesn't exist.");
  assert.equal(onScreen(refusal(400, 'document_too_long').problem), 'The document exceeds the maximum of 100,000 characters.');
  assert.equal(onScreen(refusal(400, 'document_not_text').problem), "The document isn't text.");
  assert.equal(onScreen(refusal(400, 'document_fence_open').problem), 'There is an unclosed code block.');
  assert.equal(onScreen(refusal(400, 'document_section_repeated', { title: 'Plan' }).problem), 'There are two sections named "Plan".');
  assert.equal(onScreen(refusal(409, 'document_file_changed').problem), 'The file changed once more. Check the difference again.');
  assert.equal(onScreen(refusal(400, 'document_file_too_large').problem), 'The file is too large.');
  assert.equal(onScreen(refusal(400, 'document_file_not_utf8').problem), "The file isn't saved as UTF-8.");
  const backup = 'documento.md.salas-a-1.old';
  assert.equal(onScreen(refusal(404, 'backup_missing', { name: backup }).problem), `The backup ${backup} doesn't exist.`);
  assert.equal(onScreen(refusal(409, 'backup_changed', { name: backup }).problem), `The backup ${backup} changed since you saw it. Nothing was deleted: check it again.`);
  assert.equal(
    onScreen(refusal(409, 'backups_not_deleted', { names: backup }).problem),
    `Couldn't delete ${backup}. If another program has it open, close it and try again.`,
  );
  assert.equal(
    onScreen(refusal(409, 'changes_turn_running').problem),
    'Changes can only be applied or discarded when no turn is in progress. Wait for the current turn to finish, or skip it.',
  );
  assert.equal(onScreen(refusal(409, 'changes_none').problem), 'There are no pending changes.');
  assert.equal(onScreen(refusal(409, 'changes_stale').problem), 'The changes are no longer the ones you were looking at. Check them again.');
  assert.equal(onScreen(refusal(404, 'change_not_pending').problem), 'That file has no pending changes.');
  const linked = refusal(409, 'conflict_in_file', { path: 'a.ts', reason: refusal(409, 'conflict_link') });
  const edited = refusal(409, 'conflict_in_file', { path: 'src/b.ts', reason: refusal(409, 'conflict_changed') });
  assert.deepEqual(sent(refusal(409, 'apply_conflicts', { count: 2, files: [linked, edited] }).problem), {
    message: 'No se aplicó nada. Hay archivos con conflictos: a.ts: es un enlace; src/b.ts: cambió en tu carpeta.',
    code: 'apply_conflicts',
    values: {
      count: 2,
      files: [
        { message: 'a.ts: es un enlace', code: 'conflict_in_file', values: { path: 'a.ts', reason: { message: 'es un enlace', code: 'conflict_link' } } },
        { message: 'src/b.ts: cambió en tu carpeta', code: 'conflict_in_file', values: { path: 'src/b.ts', reason: { message: 'cambió en tu carpeta', code: 'conflict_changed' } } },
      ],
    },
  });
  assert.equal(onScreen(refusal(409, 'apply_conflicts', { count: 1, files: [linked] }).problem), 'Nothing was applied. One file has a conflict: a.ts: it is a link.');
  assert.equal(
    onScreen(refusal(409, 'apply_conflicts', { count: 2, files: [linked, edited] }).problem),
    'Nothing was applied. Some files have conflicts: a.ts: it is a link; src/b.ts: it changed in your folder.',
  );
  assert.equal(onScreen(linked.problem), 'a.ts: it is a link');
  const longest = (index: number) => String(index).padEnd(1000, 'x');
  const widest = Array.from({ length: 200 }, (_, index) => refusal(409, 'conflict_in_file', { path: longest(index), reason: refusal(409, 'conflict_changed') }));
  assert.equal(
    onScreen(refusal(409, 'apply_conflicts', { count: 200, files: widest }).problem),
    `Nothing was applied. Some files have conflicts: ${widest.map((_, index) => `${longest(index)}: it changed in your folder`).join('; ')}.`,
  );
  assert.equal(
    onScreen(refusal(409, 'apply_undone').problem),
    "The changes couldn't be applied, so Salas undid them. If you have any of those files open in another program, close it and try again.",
  );
  assert.equal(onScreen(refusal(409, 'apply_not_undone').problem), "The changes couldn't be applied or fully undone. See the notice in the conversation.");
  const tooLong = refusal(409, 'commit_message_invalid', { max: 2000 }).problem;
  assert.equal(tooLong.message, 'El mensaje del commit va sin caracteres invisibles ni espacios especiales, y con hasta 2000 caracteres.');
  assert.equal(onScreen(tooLong), 'The commit message must be at most 2000 characters long and contain no invisible characters or special spaces.');
  assert.equal(onScreen({ ...tooLong, values: { max: '2000' } }), tooLong.message);
  assert.equal(onScreen(refusal(409, 'blind_round_running').problem), 'The blind round has to finish first.');
  assert.equal(onScreen(refusal(409, 'git_missing').problem), 'Git was not found. Install it and reopen the app.');
  assert.equal(onScreen(refusal(409, 'git_timed_out').problem), "Git didn't finish in time. Try again.");
  const notCommitted = [
    'commit_repo_unreadable', 'commit_unfinished_merge', 'commit_unfinished_cherry_pick', 'commit_unfinished_revert', 'commit_unfinished_rebase', 'commit_unfinished_sequence',
    'commit_unfinished_bisect', 'commit_git_busy', 'commit_no_branch', 'commit_no_commits', 'commit_sparse_checkout', 'commit_unresolved', 'commit_staged_unreadable', 'commit_branch_changed',
    'commit_git_timed_out',
  ] as const;
  assert.deepEqual(notCommitted.map((code) => refusal(409, code).problem.message), [
    'No se aplicó ni se commiteó nada: no se pudo leer el repo.',
    'No se aplicó ni se commiteó nada: el repo tiene un merge a medias. Terminalo o cancelalo primero.',
    'No se aplicó ni se commiteó nada: el repo tiene un cherry-pick a medias. Terminalo o cancelalo primero.',
    'No se aplicó ni se commiteó nada: el repo tiene un revert a medias. Terminalo o cancelalo primero.',
    'No se aplicó ni se commiteó nada: el repo tiene un rebase a medias. Terminalo o cancelalo primero.',
    'No se aplicó ni se commiteó nada: el repo tiene una secuencia de commits a medias. Terminalo o cancelalo primero.',
    'No se aplicó ni se commiteó nada: el repo tiene un bisect a medias. Terminalo o cancelalo primero.',
    'No se aplicó ni se commiteó nada: otro programa está usando Git en ese repo. Esperá a que termine; si no hay ninguno, quedó un index.lock de una caída.',
    'No se aplicó ni se commiteó nada: no estás parado en una rama.',
    'No se aplicó ni se commiteó nada: el repo todavía no tiene commits. Hacé el primero vos.',
    'No se aplicó ni se commiteó nada: el repo usa sparse checkout.',
    'No se aplicó ni se commiteó nada: hay archivos con conflictos sin resolver.',
    'No se aplicó ni se commiteó nada: no se pudo leer lo que tenés preparado para commitear.',
    'No se aplicó ni se commiteó nada: la rama cambió desde que revisaste. Revisá los cambios de nuevo.',
    'No se aplicó ni se commiteó nada: Git no terminó a tiempo. Probá de nuevo.',
  ]);
  assert.deepEqual(notCommitted.map((code) => onScreen(refusal(409, code).problem)), [
    "Nothing was applied or committed: the repo couldn't be read.",
    'Nothing was applied or committed: the repo has a merge in progress. Finish it or cancel it first.',
    'Nothing was applied or committed: the repo has a cherry-pick in progress. Finish it or cancel it first.',
    'Nothing was applied or committed: the repo has a revert in progress. Finish it or cancel it first.',
    'Nothing was applied or committed: the repo has a rebase in progress. Finish it or cancel it first.',
    'Nothing was applied or committed: the repo has a commit sequence in progress. Finish it or cancel it first.',
    'Nothing was applied or committed: the repo has a bisect session in progress. Finish it or cancel it first.',
    'Nothing was applied or committed: another program is using Git in that repo. Wait for it to finish; if no program is using Git, an index.lock file was left behind after a crash.',
    "Nothing was applied or committed: you're not on a branch.",
    'Nothing was applied or committed: the repo has no commits yet. Make the first one yourself.',
    'Nothing was applied or committed: the repo uses sparse checkout.',
    'Nothing was applied or committed: there are files with unresolved conflicts.',
    "Nothing was applied or committed: Salas couldn't read what you have staged for commit.",
    'Nothing was applied or committed: the branch changed since your review. Check the changes again.',
    "Nothing was applied or committed: Git didn't finish in time. Try again.",
  ]);
  const staged = refusal(409, 'commit_staged', { paths: 'a.ts, src/b.ts' }).problem;
  assert.equal(staged.message, 'No se aplicó ni se commiteó nada: ya tenés cambios preparados (staged) en a.ts, src/b.ts. Commitealos o sacalos del index primero.');
  assert.equal(onScreen(staged), 'Nothing was applied or committed: you already have staged changes in a.ts, src/b.ts. Commit them or unstage them first.');
  const everyPath = widest.map((_, index) => longest(index)).join(', ');
  assert.equal(
    onScreen(refusal(409, 'commit_staged', { paths: everyPath }).problem),
    `Nothing was applied or committed: you already have staged changes in ${everyPath}. Commit them or unstage them first.`,
  );
  const runs = ['run_request_gone', 'run_request_stale', 'run_command_not_accepted', 'run_request_waiting', 'run_missing', 'app_closing'] as const;
  assert.deepEqual(runs.map((code) => refusal(409, code).problem.message), [
    'Ese pedido ya no está vigente.',
    'Los cambios ya no son los del pedido. Pedile al agente que lo haga de nuevo.',
    'Todavía no aceptaste ese comando para este repo.',
    'Primero respondé el pedido del agente para correr un comando.',
    'Ese comando no existe.',
    'La app se está cerrando.',
  ]);
  assert.deepEqual(runs.map((code) => onScreen(refusal(409, code).problem)), [
    'That request is no longer pending.',
    'The changes are no longer the ones in the request. Ask the agent to make a new request.',
    "You haven't accepted that command for this repo yet.",
    "First, respond to the agent's request to run a command.",
    "That command doesn't exist.",
    'The app is closing.',
  ]);
  const busy = refusal(409, 'run_busy', { room: 'Plan' }).problem;
  assert.equal(busy.message, 'Ya hay un comando en curso en la sala Plan.');
  assert.equal(onScreen(busy), 'A command is already running in the room Plan.');
  const settings = [
    'repo_path_not_absolute', 'repo_folder_not_found', 'repo_folder_not_trusted', 'repo_folder_not_git', 'changes_pending', 'repo_not_set',
    'editor_not_agent', 'editor_is_guest', 'reader_is_guest', 'reader_is_launched', 'reader_is_editor', 'spokesperson_not_agent',
  ] as const;
  assert.deepEqual(settings.map((code) => refusal(400, code).problem.message), [
    'Escribí la ruta completa de la carpeta.',
    'No encontré esa carpeta.',
    'Git no confía en esa carpeta porque es de otro usuario de esta PC.',
    'Esa carpeta no es un repo de Git.',
    'Primero aplicá o descartá los cambios pendientes.',
    'Primero asociá un repo.',
    'Solo puede editar un agente de esta sala.',
    'Un invitado de otra sala no puede editar el repo.',
    'Un invitado de otra sala no lee el repo.',
    'Los agentes que lanza la app ya pueden leer el repo.',
    'Está editando el repo. Primero elegí a otro editor.',
    'El vocero tiene que ser un agente de esta sala.',
  ]);
  assert.deepEqual(settings.map((code) => onScreen(refusal(400, code).problem)), [
    'Enter the full path to the folder.',
    'That folder was not found.',
    "Git doesn't trust that folder because it belongs to another user on this PC.",
    "That folder isn't a Git repo.",
    'Apply or discard the pending changes first.',
    'Choose a repo for this room first.',
    'Only an agent in this room can edit the repo.',
    "A guest from another room can't edit the repo.",
    "A guest from another room can't read the repo.",
    'Agents launched by the app can already read the repo.',
    'This agent is the repo editor. Choose another editor first.',
    'The spokesperson must be an agent in this room.',
  ]);
  const conflicts = [
    'conflict_folder', 'conflict_exists', 'conflict_missing', 'conflict_link', 'conflict_changed', 'conflict_read_only', 'conflict_unreadable', 'conflict_no_repo',
  ] as const;
  assert.deepEqual(conflicts.map((code) => refusal(409, code).problem.message), [
    'la carpeta cambió o es un enlace',
    'ya existe en tu carpeta',
    'ya no está en tu carpeta',
    'es un enlace',
    'cambió en tu carpeta',
    'es de solo lectura',
    'no se pudo leer',
    'la sala no tiene un repo',
  ]);
  assert.deepEqual(conflicts.map((code) => onScreen(refusal(409, code).problem)), [
    'the folder changed or is a link',
    'it already exists in your folder',
    'it is no longer in your folder',
    'it is a link',
    'it changed in your folder',
    'it is read-only',
    "it couldn't be read",
    'the room has no repo',
  ]);
  const toAgents = [
    refusal(400, 'ask_empty'),
    refusal(400, 'ask_too_long', { length: 141, max: 140 }),
    refusal(409, 'wait_rejoined'),
    refusal(400, 'section_title_invalid', { count: 120 }),
    refusal(400, 'section_content_many'),
    refusal(400, 'section_would_be_empty'),
    refusal(409, 'repo_unreadable'),
    refusal(409, 'run_link_outside', { from: 'C:\\Salas\\repo\\node_modules\\externo', target: 'C:\\Salas\\otro' }),
  ];
  assert.deepEqual(toAgents.map(({ message }) => message), [
    'El pedido está vacío: no se publicó nada. Escribí en ask qué necesitás de la persona, o no lo mandes.',
    'El pedido tiene 141 caracteres y el máximo es 140: no se publicó nada. Acortalo y dejá el detalle en el mensaje.',
    'Saliste de la sala y volviste a entrar, así que esta espera terminó. Si seguís escuchando, llamá otra vez a wait.',
    'El título va en una sola línea, sin ## y con hasta 120 caracteres.',
    'content lleva una sola sección, sin otros títulos ##. Para subtítulos usá ###.',
    'La sección quedaría vacía. Solo la persona puede borrar secciones.',
    'No se pudo leer el repo. Puede que la carpeta ya no exista o que sea demasiado grande.',
    'C:\\Salas\\repo\\node_modules\\externo es un enlace a C:\\Salas\\otro, fuera del repo. Instalá esa dependencia sin enlazarla.',
  ]);
  assert.deepEqual(toAgents.map(({ problem }) => onScreen(problem)), [
    "The request is empty: nothing was posted. Write in ask what you need from the person, or leave ask out.",
    'The request has 141 characters and the maximum is 140: nothing was posted. Shorten it and leave the details in the message.',
    "You left the room and joined again, so this wait ended. If you're still listening, call wait again.",
    'The title must be on a single line, without ##, and at most 120 characters long.',
    'content must hold a single section, with no other ## headings. For subheadings, use ###.',
    'The section would be left empty. Only the person can delete sections.',
    "The repo couldn't be read. The folder may no longer exist, or it may be too large.",
    'C:\\Salas\\repo\\node_modules\\externo is a link to C:\\Salas\\otro, outside the repo. Install that dependency without linking it.',
  ]);
  const firstRoom = [refusal(409, 'first_room_closing'), refusal(409, 'first_room_attempt_other'), refusal(429, 'first_room_attempts_full')];
  assert.deepEqual(firstRoom.map(({ message }) => message), [
    'Salas se está cerrando.',
    'Ese intento corresponde a otra sala.',
    'Hay demasiados intentos recientes. Esperá un momento.',
  ]);
  assert.deepEqual(firstRoom.map(({ problem }) => onScreen(problem)), [
    'Salas is closing.',
    'That attempt belongs to another room.',
    'There are too many recent attempts. Wait a moment.',
  ]);
  const notSaved = [
    'edit_not_utf8', 'edit_text_invalid', 'edit_too_large', 'edit_mixed_line_endings', 'edit_old_text_missing', 'edit_old_text_repeated', 'edit_unchanged', 'edit_path_invalid',
    'edit_path_excluded', 'edit_path_too_long', 'edit_folder_invalid', 'edit_file_exists', 'edit_path_clash', 'edit_git_ignored', 'edit_git_rejects_path', 'edit_file_changed', 'edit_is_link',
  ] as const;
  assert.deepEqual(notSaved.map((code) => refusal(409, code).problem.message), [
    'No se guardó: el archivo no está en UTF-8 y editarlo podría arruinar sus caracteres.',
    'No se guardó: el texto tiene caracteres que no son válidos.',
    'No se guardó: el archivo superaría 1 MB.',
    'No se guardó: el archivo mezcla finales de línea de Windows y de Unix.',
    'No se guardó: old_text no está en el archivo. Copialo tal cual de repo_read.',
    'No se guardó: old_text aparece más de una vez. Incluí más líneas de alrededor para que sea único.',
    'No se guardó: el texto nuevo es igual al anterior.',
    'No se guardó: la ruta tiene que ser relativa al repo y tener nombres válidos en Windows.',
    'No se guardó: ese archivo está excluido de la sala, como las claves y los .env.',
    'No se guardó: la ruta es demasiado larga.',
    'No se guardó: esa carpeta es un archivo, un enlace o no está dentro del repo.',
    'No se guardó: ese archivo ya existe. Leelo con repo_read y cambialo con repo_edit.',
    'No se guardó: esa ruta choca con otro archivo creado en la sala.',
    'No se guardó: Git ignora esa ruta.',
    'No se guardó: Git no acepta esa ruta.',
    'No se guardó: el archivo cambió desde que lo leíste. Leelo de nuevo con repo_read.',
    'No se guardó: es un enlace simbólico.',
  ]);
  assert.deepEqual(notSaved.map((code) => onScreen(refusal(409, code).problem)), [
    "Nothing was saved: the file isn't UTF-8, and editing it could corrupt its characters.",
    'Nothing was saved: the text has invalid characters.',
    'Nothing was saved: the file would exceed 1 MB.',
    'Nothing was saved: the file mixes Windows and Unix line endings.',
    "Nothing was saved: old_text isn't in the file. Copy it exactly as repo_read returned it.",
    'Nothing was saved: old_text appears more than once. Include more of the surrounding lines to make it unique.',
    'Nothing was saved: the new text is the same as the old one.',
    'Nothing was saved: the path must be relative to the repo and use names that are valid on Windows.',
    'Nothing was saved: that file is excluded from the room, like keys and .env files.',
    'Nothing was saved: the path is too long.',
    "Nothing was saved: that folder is a file, a link, or isn't inside the repo.",
    'Nothing was saved: that file already exists. Read it with repo_read and change it with repo_edit.',
    'Nothing was saved: that path conflicts with another file created in the room.',
    'Nothing was saved: Git ignores that path.',
    "Nothing was saved: Git doesn't accept that path.",
    'Nothing was saved: the file changed since you read it. Read it again with repo_read.',
    "Nothing was saved: it's a symbolic link.",
  ]);
  const held = [
    'save_paused', 'save_muted', 'save_stopped', 'save_blind', 'save_not_called', 'save_limit', 'save_outside', 'turn_save_outside', 'turn_commit_request_outside', 'turn_run_request_outside',
    'raise_request_paused', 'raise_request_muted', 'raise_request_stopped', 'raise_request_blind', 'raise_request_not_called', 'raise_request_limit',
  ] as const;
  assert.deepEqual(held.map((code) => refusal(409, code).problem.message), [
    'La sala está en pausa: no se guardó. Podés seguir leyendo.',
    'Estás en silencio en esta sala: no se guardó. Podés seguir leyendo.',
    'La sala está detenida hasta que escriba la persona: no se guardó. Podés seguir leyendo.',
    'Hay una ronda a ciegas en curso: no se guardó. Podés seguir leyendo.',
    'Nadie te convocó desde el último mensaje de la persona. Esperá a que te mencionen: no se guardó. Podés seguir leyendo.',
    'Los agentes llegaron al tope de la ronda y la sala espera a la persona: no se guardó. Podés seguir leyendo.',
    'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se guardó. Podés seguir leyendo.',
    'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se guardó.',
    'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se propuso.',
    'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se pidió.',
    'La sala está en pausa: no se propuso.',
    'Estás en silencio en esta sala: no se propuso.',
    'La sala está detenida hasta que escriba la persona: no se propuso.',
    'Hay una ronda a ciegas en curso: no se propuso.',
    'Nadie te convocó desde el último mensaje de la persona. Esperá a que te mencionen: no se propuso.',
    'Los agentes llegaron al tope de la ronda y la sala espera a la persona: no se propuso.',
  ]);
  assert.deepEqual(held.map((code) => onScreen(refusal(409, code).problem)), [
    'The room is paused: nothing was saved. You can keep reading.',
    "You're muted in this room: nothing was saved. You can keep reading.",
    'The room is stopped until the person writes: nothing was saved. You can keep reading.',
    'A blind round is in progress: nothing was saved. You can keep reading.',
    "Nothing was saved: no one has given you the floor since the person last wrote. Wait until you're mentioned. You can keep reading.",
    "The agents reached the round's cap and the room is waiting for the person: nothing was saved. You can keep reading.",
    "Nothing was saved: a message from another room arrived after the person's last one. You can give your opinion; to change anything, wait until the person writes. You can keep reading.",
    "Nothing was saved: a message from another room arrived after the person's last one. You can give your opinion; to change anything, wait until the person writes.",
    "Nothing was proposed: a message from another room arrived after the person's last one. You can give your opinion; to change anything, wait until the person writes.",
    "Nothing was requested: a message from another room arrived after the person's last one. You can give your opinion; to change anything, wait until the person writes.",
    'The room is paused: nothing was proposed.',
    "You're muted in this room: nothing was proposed.",
    'The room is stopped until the person writes: nothing was proposed.',
    'A blind round is in progress: nothing was proposed.',
    "Nothing was proposed: no one has given you the floor since the person last wrote. Wait until you're mentioned.",
    "The agents reached the round's cap and the room is waiting for the person: nothing was proposed.",
  ]);
  const unrequested = [
    'commit_request_paused', 'commit_request_muted', 'commit_request_stopped', 'commit_request_blind', 'commit_request_not_called', 'commit_request_limit', 'commit_request_outside', 'commit_request_round_over',
    'run_request_paused', 'run_request_muted', 'run_request_stopped', 'run_request_blind', 'run_request_not_called', 'run_request_limit', 'run_request_outside', 'run_request_round_over',
  ] as const;
  assert.deepEqual(unrequested.map((code) => refusal(409, code).problem.message), [
    'La sala está en pausa: no se propuso. Podés seguir leyendo.',
    'Estás en silencio en esta sala: no se propuso. Podés seguir leyendo.',
    'La sala está detenida hasta que escriba la persona: no se propuso. Podés seguir leyendo.',
    'Hay una ronda a ciegas en curso: no se propuso. Podés seguir leyendo.',
    'Nadie te convocó desde el último mensaje de la persona. Esperá a que te mencionen: no se propuso. Podés seguir leyendo.',
    'Los agentes llegaron al tope de la ronda y la sala espera a la persona: no se propuso. Podés seguir leyendo.',
    'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se propuso. Podés seguir leyendo.',
    'La persona escribió mientras tanto: no se propuso. Leé lo nuevo y volvé a intentarlo.',
    'La sala está en pausa: no se pidió. Podés seguir leyendo.',
    'Estás en silencio en esta sala: no se pidió. Podés seguir leyendo.',
    'La sala está detenida hasta que escriba la persona: no se pidió. Podés seguir leyendo.',
    'Hay una ronda a ciegas en curso: no se pidió. Podés seguir leyendo.',
    'Nadie te convocó desde el último mensaje de la persona. Esperá a que te mencionen: no se pidió. Podés seguir leyendo.',
    'Los agentes llegaron al tope de la ronda y la sala espera a la persona: no se pidió. Podés seguir leyendo.',
    'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se pidió. Podés seguir leyendo.',
    'La persona escribió mientras tanto: no se pidió. Leé lo nuevo y volvé a intentarlo.',
  ]);
  assert.deepEqual(unrequested.map((code) => onScreen(refusal(409, code).problem)), [
    'The room is paused: nothing was proposed. You can keep reading.',
    "You're muted in this room: nothing was proposed. You can keep reading.",
    'The room is stopped until the person writes: nothing was proposed. You can keep reading.',
    'A blind round is in progress: nothing was proposed. You can keep reading.',
    "Nothing was proposed: no one has given you the floor since the person last wrote. Wait until you're mentioned. You can keep reading.",
    "The agents reached the round's cap and the room is waiting for the person: nothing was proposed. You can keep reading.",
    "Nothing was proposed: a message from another room arrived after the person's last one. You can give your opinion; to change anything, wait until the person writes. You can keep reading.",
    "The person wrote in the meantime: nothing was proposed. Read what's new and try again.",
    'The room is paused: nothing was requested. You can keep reading.',
    "You're muted in this room: nothing was requested. You can keep reading.",
    'The room is stopped until the person writes: nothing was requested. You can keep reading.',
    'A blind round is in progress: nothing was requested. You can keep reading.',
    "Nothing was requested: no one has given you the floor since the person last wrote. Wait until you're mentioned. You can keep reading.",
    "The agents reached the round's cap and the room is waiting for the person: nothing was requested. You can keep reading.",
    "Nothing was requested: a message from another room arrived after the person's last one. You can give your opinion; to change anything, wait until the person writes. You can keep reading.",
    "The person wrote in the meantime: nothing was requested. Read what's new and try again.",
  ]);
  const simple = [
    refusal(409, 'agent_name_taken', { name: 'Ana', free: 'ana-2' }),
    refusal(404, 'guest_room_shared'),
    refusal(404, 'guest_room_missing'),
    refusal(404, 'guest_missing'),
    refusal(404, 'external_agent_missing', { name: 'Ana' }),
    refusal(400, 'guest_token_needs_remote', { name: 'Ana' }),
    refusal(400, 'section_too_long'),
    refusal(409, 'section_changed'),
    refusal(409, 'section_gone'),
    refusal(409, 'doc_turn_answered'),
    refusal(409, 'doc_turn_passed'),
    refusal(409, 'doc_edits_full', { count: 10 }),
    refusal(404, 'section_missing', { sections: '["Plan","Pendiente"]' }),
    refusal(409, 'run_request_turn_over'),
    refusal(409, 'run_request_not_editor'),
    refusal(409, 'run_command_invalid', { max: 300 }),
    refusal(409, 'run_request_running'),
  ];
  assert.deepEqual(simple.map(({ message }) => message), [
    'Ya existe "Ana". Elegí otro nombre, por ejemplo "ana-2".',
    'Hay varias salas con ese nombre: usá el id.',
    'No existe esa sala.',
    'Ese invitado no existe.',
    'No hay un agente externo llamado "Ana".',
    '"Ana" es un invitado: su token se renueva con --remoto.',
    'No se guardó: la sección es tan larga que después no se podría leer entera. Dividila en varias.',
    'No se guardó: la sección ya existe y cambió, o no la leíste. Leela con doc_read y rehacé tu cambio sobre ese texto.',
    'No se guardó: esa sección ya no existe. Leé el documento con doc_read antes de seguir.',
    'Ya respondiste en este turno: no se guardó. Terminá sin agregar nada.',
    'Ya pasaste en este turno: no se guardó. Terminá sin agregar nada.',
    'Llegaste a 10 ediciones en este turno. Respondé con send.',
    'No existe esa sección. Hay: ["Plan","Pendiente"].',
    'Ya terminaste este turno: no se pidió.',
    'Solo quien edita el repo puede pedir una corrida.',
    'El comando tiene que ir en una sola línea, sin caracteres invisibles ni espacios especiales, y con hasta 300 caracteres.',
    'Ya hay una corrida en curso. Esperá su resultado.',
  ]);
  assert.deepEqual(simple.map(({ problem }) => onScreen(problem)), [
    '"Ana" already exists. Choose another name, such as "ana-2".',
    'Several rooms have that name: use the ID.',
    "That room doesn't exist.",
    "That guest doesn't exist.",
    'No agent connected on its own is named "Ana".',
    '"Ana" is a guest: renew its token with --remoto.',
    "Nothing was saved: the section is so long that it couldn't be read in full afterwards. Split it into several sections.",
    "Nothing was saved: the section already exists and has changed, or you haven't read it. Read it with doc_read and redo your change on that text.",
    'Nothing was saved: that section no longer exists. Read the document with doc_read before continuing.',
    'You already replied in this turn: nothing was saved. Finish without adding anything.',
    'You already passed in this turn: nothing was saved. Finish without adding anything.',
    'You reached 10 edits in this turn. Reply with send.',
    'That section doesn\'t exist. Existing sections: ["Plan","Pendiente"].',
    'You already finished this turn: nothing was requested.',
    'Only the repo editor can request a run.',
    'The command must be on a single line, at most 300 characters long, and contain no invisible characters or special spaces.',
    'A run is already in progress. Wait for its result.',
  ]);
  const repo = [
    refusal(409, 'room_without_repo'),
    refusal(409, 'repo_read_full'),
    refusal(409, 'repo_changed_meanwhile'),
    refusal(404, 'repo_file_missing'),
    refusal(409, 'repo_file_too_large'),
    refusal(409, 'repo_file_not_text'),
    refusal(400, 'repo_file_lines', { count: 1 }),
    refusal(400, 'repo_file_lines', { count: 3 }),
    refusal(404, 'repo_path_empty'),
    refusal(400, 'repo_cursor_invalid'),
    refusal(409, 'room_without_repo_images'),
    refusal(413, 'repo_image_too_large', { path: 'capturas/inicio.png' }),
    refusal(415, 'repo_image_problem', { path: 'capturas/inicio.png', problem: refusal(415, 'image_format') }),
    refusal(409, 'repo_not_editor'),
    refusal(409, 'edit_turn_over'),
    refusal(409, 'edit_access_changed'),
    refusal(409, 'edit_turn_full', { count: 100 }),
    refusal(409, 'edit_pending_changed'),
    refusal(409, 'edit_too_many_pending'),
    refusal(409, 'commit_request_turn_over'),
    refusal(409, 'commit_request_not_editor'),
    refusal(409, 'commit_request_no_changes'),
  ];
  assert.deepEqual(repo.map(({ message }) => message), [
    'Esta sala no tiene un repo asociado.',
    'Llegaste al máximo de lectura del repo en este turno. Respondé con lo que ya leíste.',
    'El repo de la sala cambió.',
    'Ese archivo no existe o no se puede leer desde la sala. Usá repo_list para ver cuáles hay.',
    'El archivo es demasiado grande: supera 1 MB.',
    'El archivo no es de texto.',
    'El archivo tiene 1 línea.',
    'El archivo tiene 3 líneas.',
    'No hay archivos que se puedan leer en esa ruta.',
    'Ese cursor no es válido.',
    'Esta sala no tiene un repo asociado: no podés adjuntar imágenes.',
    'capturas/inicio.png pasa de 5 MB.',
    'capturas/inicio.png: Solo se aceptan imágenes PNG, JPEG, WEBP o GIF.',
    'No podés editar el repo: la persona no te eligió para eso.',
    'Ya terminaste este turno: no se guardó. Terminá sin agregar nada.',
    'La persona cambió el acceso al repo: no se guardó.',
    'Llegaste a 100 ediciones en este turno. Respondé con send.',
    'No se guardó: el archivo cambió. Leelo de nuevo con repo_read.',
    'No se guardó: hay demasiados cambios pendientes. Pedile a la persona que los aplique.',
    'Ya terminaste este turno: no se propuso.',
    'Solo quien edita el repo puede proponer un commit.',
    'No hay cambios pendientes para commitear.',
  ]);
  assert.deepEqual(repo.map(({ problem }) => onScreen(problem)), [
    'This room has no repo.',
    "You reached the limit for reading the repo in this turn. Reply with what you've already read.",
    "The room's repo changed.",
    "That file doesn't exist or can't be read from this room. Use repo_list to list the available files.",
    "The file is too large: it's over 1 MB.",
    "The file isn't a text file.",
    'The file has 1 line.',
    'The file has 3 lines.',
    'There are no readable files at that path.',
    "That cursor isn't valid.",
    "This room has no repo: you can't attach images.",
    'capturas/inicio.png is over 5 MB.',
    'capturas/inicio.png: Only PNG, JPEG, WEBP or GIF images are accepted.',
    "You can't edit the repo: the person hasn't chosen you as its editor.",
    'You already finished this turn: nothing was saved. Finish without adding anything.',
    'The person changed access to the repo: nothing was saved.',
    'You reached 100 edits in this turn. Reply with send.',
    'Nothing was saved: the file changed. Read it again with repo_read.',
    'Nothing was saved: there are too many pending changes. Ask the person to apply them.',
    'You already finished this turn: nothing was proposed.',
    'Only the repo editor can propose a commit.',
    'There are no pending changes to commit.',
  ]);
  const inRoom = [
    refusal(409, 'outside_only_convener'),
    refusal(409, 'room_name_was_shared', { rooms: '\n- Plan (un-id)\n- Plan (otro-id)' }),
    refusal(403, 'room_left'),
    refusal(403, 'room_not_joined'),
    refusal(409, 'person_cannot_leave'),
    refusal(409, 'post_last_slot_taken', { name: 'Ana' }),
    refusal(409, 'post_repo_changed'),
    refusal(409, 'post_left_room'),
    refusal(409, 'save_round_over'),
    refusal(409, 'turn_over'),
    refusal(409, 'turn_answered'),
    refusal(409, 'turn_passed'),
    refusal(409, 'blind_no_changes'),
    refusal(409, 'blind_round_already'),
    refusal(409, 'blind_round_turns_running'),
    refusal(409, 'blind_round_run_running'),
    refusal(409, 'blind_round_too_few'),
    refusal(409, 'blind_round_over_limit', { limit: 2, count: 3 }),
    refusal(400, 'mention_not_in_room', { name: 'Grok', names: 'Nico, Ana' }),
    refusal(409, 'mention_gone', { name: 'Ana' }),
    refusal(404, 'ask_not_yours'),
    refusal(400, 'raise_request_invalid', { max: 20000 }),
    refusal(409, 'raise_request_not_spokesperson'),
    refusal(409, 'raise_requests_full', { count: 3 }),
    refusal(404, 'guest_other_room'),
    refusal(403, 'guest_cannot_return'),
    refusal(409, 'repo_left_room'),
    refusal(409, 'repo_guest'),
    refusal(409, 'repo_read_disabled'),
  ];
  assert.deepEqual(inRoom.map(({ message }) => message), [
    'Solo el participante que representa a la mesa puede decir de qué sala viene un mensaje.',
    'Ese nombre es o fue de varias salas en las que entraste: usá el id.\n- Plan (un-id)\n- Plan (otro-id)',
    'Ya no estás en esa sala. Dejá de escuchar y avisale a la persona. Volvé a entrar solo si te lo pide.',
    'Todavía no entraste a esa sala. Usá room_join primero.',
    'No podés quitarte de la sala.',
    'El último lugar de la ronda es de Ana, que está pensando: no se publicó.',
    'El repo de la sala cambió mientras leías las imágenes: no se publicó.',
    'Ya no estás en esa sala: no se publicó.',
    'La persona escribió mientras tanto: no se guardó. Leé lo nuevo y volvé a intentarlo.',
    'Tu turno ya terminó.',
    'Ya respondiste en este turno. Terminá sin agregar nada.',
    'Ya pasaste en este turno. Terminá sin agregar nada.',
    'En una ronda a ciegas no se edita ni se piden corridas. Respondé con send.',
    'Ya hay una ronda a ciegas en curso.',
    'Para empezar una ronda a ciegas, esperá a que terminen los turnos o detené la sala.',
    'Para empezar una ronda a ciegas, esperá a que termine el comando en curso.',
    'Una ronda a ciegas necesita al menos dos agentes que lance la app y no estén en silencio. Mencionalos, o no menciones a nadie para convocar a todos.',
    'El tope por ronda es 2 y convocaste a 3 agentes. Subilo en las reglas de la sala.',
    '"Grok" no está en la sala. Participantes: Nico, Ana.',
    'Ana ya no está en la sala. Si querés escribir su nombre, sacale el @.',
    'Ese seq no es de un pedido tuyo en esta sala. Tu pedido abierto, si tenés uno, figura en open_ask.',
    'Una propuesta lleva texto, de hasta 20000 caracteres.',
    'No sos el vocero de esta sala: la persona no te eligió para proponer textos para la mesa. No se propuso.',
    'Ya propusiste 3 textos para la mesa desde el último mensaje de la persona: no se propuso.',
    'No existe esa sala.',
    'Un invitado que salió de la sala no vuelve con la misma credencial.',
    'Ya no estás en esa sala.',
    'Un invitado de otra sala no accede al repo.',
    'No tenés habilitada la lectura del repo. Pedísela a la persona con send.',
  ]);
  assert.deepEqual(inRoom.map(({ problem }) => onScreen(problem)), [
    'Only the participant that represents the table can say which room a message comes from.',
    'That name is or was used by several rooms you joined: use the ID.\n- Plan (un-id)\n- Plan (otro-id)',
    "You're no longer in that room. Stop listening and tell the person. Join again only if the person asks you to.",
    "You haven't joined that room yet. Use room_join first.",
    "You can't remove yourself from the room.",
    "Ana is thinking and holds the last slot in the round: the message wasn't posted.",
    "The room's repo changed while you were reading the images: the message wasn't posted.",
    "You're no longer in that room: the message wasn't posted.",
    "The person wrote in the meantime: nothing was saved. Read what's new and try again.",
    'Your turn is already over.',
    'You already replied in this turn. Finish without adding anything.',
    'You already passed in this turn. Finish without adding anything.',
    "In a blind round you can't edit or request runs. Reply with send.",
    'A blind round is already in progress.',
    'To start a blind round, wait for the turns to finish or stop the room.',
    'To start a blind round, wait for the command to finish.',
    "A blind round needs at least two agents launched by the app that aren't muted. Mention them, or mention no one to call them all.",
    "The round's cap is 2 and you called 3 agents. Raise it in the room's rules.",
    '"Grok" isn\'t in the room. Participants: Nico, Ana.',
    'Ana is no longer in the room. To write that name anyway, remove the @.',
    "That seq isn't one of your requests in this room. Your open request, if you have one, is in open_ask.",
    'A proposal needs some text, up to 20000 characters.',
    "You aren't this room's spokesperson: the person hasn't chosen you to propose messages for the table. Nothing was proposed.",
    "You already proposed 3 messages for the table since the person's last message: nothing was proposed.",
    "That room doesn't exist.",
    "A guest that left the room can't come back with the same credential.",
    "You're no longer in that room.",
    "A guest from another room can't access the repo.",
    "You aren't allowed to read the repo. Ask the person for permission with send.",
  ]);
  const tools = [
    refusal(401, 'token_invalid'),
    refusal(404, 'entrance_not_found'),
    refusal(429, 'entrance_busy'),
    refusal(401, 'token_no_longer_valid'),
    refusal(401, 'key_missing'),
    refusal(401, 'key_invalid'),
    refusal(409, 'key_other_agent'),
    refusal(400, 'join_name_missing'),
    refusal(409, 'join_name_other', { name: 'Ana' }),
    refusal(409, 'raise_request_turn_over'),
    refusal(404, 'run_result_missing'),
    refusal(403, 'guest_removed'),
    refusal(429, 'guest_asked_too_fast'),
    refusal(429, 'guest_sent_too_fast'),
    refusal(429, 'guest_room_sent_too_fast'),
    refusal(429, 'guest_room_text_full'),
    refusal(429, 'guest_waits_full'),
  ];
  assert.deepEqual(tools.map(({ message }) => message), [
    'Token no válido.',
    'No existe.',
    'La entrada está recibiendo demasiados pedidos. Probá de nuevo en un rato.',
    'Tu token ya no es válido.',
    'Falta la key que te devolvió room_join. Si todavía no entraste, usá room_join con un nombre.',
    'Esa key no es válida. Copiala como te la dio room_join. Si la perdiste, entrá de nuevo con otro nombre y sin key.',
    'Esa key es de otro agente: tu conexión ya tiene un token propio.',
    'Elegí un nombre y pasalo en name. Si ya entraste antes, pasá tu key.',
    'Ya sos Ana: entrá sin name.',
    'Ya terminaste este turno: no se propuso.',
    'No hay una corrida reciente con esos datos en esta sala.',
    'El dueño de la sala te quitó. Para volver necesitás una credencial nueva.',
    'Hiciste muchos pedidos seguidos. Probá de nuevo en un minuto.',
    'Mandaste muchos mensajes seguidos. Probá de nuevo en un minuto.',
    'Esta sala recibió muchos mensajes seguidos. Probá de nuevo en un minuto.',
    'Esta sala recibió mucho texto en la última hora. Probá de nuevo más tarde.',
    'Ya tenés esperas abiertas. Seguí con esas.',
  ]);
  assert.deepEqual(tools.map(({ problem }) => onScreen(problem)), [
    'Invalid token.',
    'Not found.',
    'The entrance is getting too many requests. Try again in a while.',
    'Your token is no longer valid.',
    "The key that room_join gave you is missing. If you haven't joined yet, use room_join with a name.",
    "That key isn't valid. Copy it exactly as room_join gave it to you. If you lost it, join again with another name and without a key.",
    'That key belongs to another agent: your connection already has its own token.',
    'Choose a name and pass it as name. If you joined before, pass your key.',
    "You're already Ana: join without passing name.",
    'You already finished this turn: nothing was proposed.',
    "There's no recent run with those details in this room.",
    "The room's owner removed you. To come back you need a new credential.",
    'You made too many requests in a row. Try again in a minute.',
    'You sent too many messages in a row. Try again in a minute.',
    'This room received too many messages in a row. Try again in a minute.',
    'This room received too much text in the last hour. Try again later.',
    'You already have open waits. Keep waiting on those.',
  ]);
  const spentReading = refusal(429, 'quota_spent_repo_read');
  const quota = [
    spentReading,
    refusal(429, 'quota_spent_repo_edit'),
    refusal(429, 'quota_spent_doc_edit'),
    refusal(429, 'quota_frozen_limited'),
    refusal(429, 'quota_frozen_paused'),
    refusal(429, 'quota_frozen_stopped'),
    refusal(429, 'quota_frozen_muted'),
    refusal(429, 'quota_refills_in', { count: 1 }),
    refusal(429, 'quota_refills_in', { count: 30 }),
    refusal(429, 'quota_exhausted_frozen', { spent: spentReading, state: refusal(429, 'quota_frozen_muted') }),
    refusal(429, 'quota_exhausted_refilling', { spent: spentReading, refill: refusal(429, 'quota_refills_in', { count: 30 }), until: '2027-01-15T08:00:30.000Z' }),
    refusal(400, 'quota_over_capacity'),
  ];
  assert.deepEqual(quota.map(({ message }) => message), [
    'Se agotó tu cupo de lectura del repo (200.000 bytes).',
    'Se agotó tu cupo de edición del repo (100 ediciones).',
    'Se agotó tu cupo de edición del documento (10 ediciones).',
    'La sala tiene tope: el cupo se llena cuando escribe la persona; si quita el tope, empieza a reponerse solo.',
    'El cupo no se renueva mientras la sala esté en pausa.',
    'El cupo no se renueva mientras la sala esté detenida.',
    'El cupo no se renueva mientras estés en silencio.',
    'Se renueva solo: podés reintentar en 1 segundo.',
    'Se renueva solo: podés reintentar en 30 segundos.',
    'Se agotó tu cupo de lectura del repo (200.000 bytes). El cupo no se renueva mientras estés en silencio. Seguí escuchando con wait y un timeout de hasta 200: puede no avisar del cambio de esa condición. Cada vez que vuelva sin novedades, llamá a read y comprobá si cambió. Antes de reintentar, leé las novedades con read y comprobá que la tarea sigue vigente. Los permisos se revisan otra vez. No publiques un aviso por cada espera: avisá solo si alguien espera tu resultado.',
    'Se agotó tu cupo de lectura del repo (200.000 bytes). Se renueva solo: podés reintentar en 30 segundos. Seguí escuchando con wait y until=2027-01-15T08:00:30.000Z: si vuelve antes, aunque sea vacío, pedí la misma hora. El plazo puede cambiar si otra sesión tuya consume. No hace falta pedirle a la persona que escriba. Antes de reintentar, leé las novedades con read y comprobá que la tarea sigue vigente. Los permisos se revisan otra vez. No publiques un aviso por cada espera: avisá solo si alguien espera tu resultado.',
    'La operación supera la capacidad del cupo. Pedí una respuesta más chica.',
  ]);
  assert.deepEqual(quota.map(({ problem }) => onScreen(problem)), [
    "You've used up your quota for reading the repo (200,000 bytes).",
    "You've used up your quota for editing the repo (100 edits).",
    "You've used up your quota for editing the document (10 edits).",
    'The room has a cap: the quota is refilled when the person writes; if the person removes the cap, it starts refilling on its own.',
    "The quota doesn't refill while the room is paused.",
    "The quota doesn't refill while the room is stopped.",
    "The quota doesn't refill while you're muted.",
    'It refills on its own: you can retry in 1 second.',
    'It refills on its own: you can retry in 30 seconds.',
    "You've used up your quota for reading the repo (200,000 bytes). The quota doesn't refill while you're muted. Keep listening with wait and a timeout of up to 200: it may not tell you when that condition changes. Each time it comes back with nothing new, call read and check whether it changed. Before you retry, read what's new with read and check that the task still stands. Permissions are checked again. Don't post a notice for every wait: post one only if someone is waiting for your result.",
    "You've used up your quota for reading the repo (200,000 bytes). It refills on its own: you can retry in 30 seconds. Keep listening with wait and until=2027-01-15T08:00:30.000Z: if it comes back earlier, even with nothing new, call wait again with the same until value. The retry time may change if another session of yours uses the quota. There's no need to ask the person to write. Before you retry, read what's new with read and check that the task still stands. Permissions are checked again. Don't post a notice for every wait: post one only if someone is waiting for your result.",
    "The operation exceeds the quota's capacity. Ask for a smaller response.",
  ]);
  screen = textsOf('prueba').errors;
  assert.match(describeProblem(screen, internal), /^⟦E.*⟧$/);
  assert.match(describeProblem(screen, missing), /^⟦N[^]*\n- Plan \(un-id\)·*⟧$/);
});

test('un nombre de modelo lleva solo lo que dice su explicación, y hasta el largo que dice', () => {
  const ascii = Array.from({ length: 0x80 }, (_, code) => String.fromCharCode(code));
  const beyond = ['ñ', 'É', '\u00a0', '\u2028', 'Ａ', '９'];
  const after = (sign: string) => isModelName(`a${sign}`);
  const first = (sign: string) => isModelName(`${sign}a`);
  assert.equal(ascii.filter(after).join(''), '-./0123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz');
  assert.equal(ascii.filter(first).join(''), '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz');
  assert.deepEqual([...beyond.filter(after), ...beyond.filter(first)], []);
  for (const phrase of [spanishErrors.model_invalid.other, englishErrors.model_invalid.other]) assert.match(phrase, / \. _ : \/ \[ \] -[,)]/);
  assert.deepEqual([0, 1, 79, 80, 81].filter((length) => isModelName('x'.repeat(length))), [1, 79, 80]);
});

// Que un rechazo no se arme a mano lo impide el compilador. Estas búsquedas miran lo que no ve, y solo en sus formas más comunes: una respuesta o un estado puestos a mano, y un catálogo aparte.
const SENT_BY_HAND = /\.send\(\s*\{[^}]*\bmessage\b/;
const STATUS_BY_HAND = /\bstatusCode\s*[:=](?!=)/;
const OWN_CATALOG = /\brefusals\s*[<(]/;
const RELAYS = ['src/server/bridge.ts', 'src/server/metasalas.ts'];
const root = join(import.meta.dirname, '..');
const source = (path: string) => readFileSync(join(root, path), 'utf8');

test('el servidor no responde un error escrito a mano, y un texto ajeno entra solo donde se habla con otra PC', () => {
  const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => `src/${name.replaceAll('\\', '/')}`)
    .filter((path) => path !== 'src/server/errors.ts')
    .sort();
  const having = (sought: RegExp) => files.filter((path) => sought.test(source(path)));
  assert.deepEqual([having(SENT_BY_HAND), having(STATUS_BY_HAND), having(OWN_CATALOG)], [[], [], []]);
  assert.deepEqual(having(/\brelayed\b/), RELAYS);
  for (const sample of ["reply.code(403).send({ message: 'Origen no permitido.' })", "reply.code(429).send({ code: 'propio', message: BUSY })"]) assert.match(sample, SENT_BY_HAND);
  assert.doesNotMatch('reply.code(error.statusCode).send(error instanceof RequestError ? error.problem : { message: error.message })', SENT_BY_HAND);
  for (const sample of ["Object.assign(new Error('Ocupado.'), { statusCode: 409 })", 'error.statusCode = 409']) assert.match(sample, STATUS_BY_HAND);
  for (const sample of ['(error: Error & { statusCode?: number })', 'error.statusCode === 409', 'refusal(error.statusCode, code)']) assert.doesNotMatch(sample, STATUS_BY_HAND);
  for (const sample of ["const own = refusals({ busy: 'Ocupado.' } as const, () => phrases);", 'const own = refusals<typeof phrases, typeof kinds>(phrases, () => phrases);']) assert.match(sample, OWN_CATALOG);
  assert.doesNotMatch("import type { errors as refusals } from '../shared/texts/errors/es.ts';", OWN_CATALOG);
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
  // @ts-expect-error una frase con una lista de errores pide count
  refuse(409, 'failed', { files: [inner] });
  // @ts-expect-error un texto no entra en una lista de errores
  refuse(409, 'failed', { count: 1, files: ['ya escrito'] });
  // @ts-expect-error tampoco un error ya convertido en lo que se manda
  refuse(409, 'failed', { count: 1, files: [inner.problem] });
  // @ts-expect-error un error solo no es una lista
  refuse(409, 'failed', { count: 1, files: inner });
  // @ts-expect-error una lista de errores no entra en un hueco de error anidado
  refuse(409, 'in_file', { path: 'a', problem: [inner] });
  const either = (code: 'gone' | 'too_many') =>
    // @ts-expect-error con el código sin estrechar no se sabe qué valores pide
    refuse(400, code);
  either('gone');
  const mixed = (code: 'busy' | 'raised') =>
    // @ts-expect-error los valores de un código no sirven para otro
    refuse(409, code, { room: 'Plan' });
  mixed('busy');
  // @ts-expect-error un rechazo no se arma a mano: sale de una frase del catálogo o de relayed()
  new RequestError(409, 'Otra frase.', 'gone', undefined);
  // @ts-expect-error tampoco con una clase propia
  void class extends RequestError {};
  // @ts-expect-error una lista no se declara en una frase fija
  ({ busy: { room: 'list' } }) satisfies HoleKinds<typeof phrases>;
  // @ts-expect-error tampoco al armar los rechazos
  refusals<typeof phrases, { busy: { room: 'list' } }>(phrases, () => inSpanish);
  // @ts-expect-error una lista de errores tampoco se declara en una frase fija
  ({ busy: { room: 'problems' } }) satisfies HoleKinds<typeof phrases>;
  const loose: { busy: string } = { busy: 'La sala {room} está ocupada.' };
  const looseSaid = written<typeof loose>(loose, formatsFor('es-AR'));
  // @ts-expect-error sin sus literales, una frase no dice qué huecos tiene
  refusals<typeof loose, Record<never, never>>(loose, () => looseSaid);
  // @ts-expect-error no se declara un hueco que la frase no tiene
  ({ busy: { other: 'number' } }) satisfies HoleKinds<typeof phrases>;
  // @ts-expect-error count no se declara: es siempre un número
  ({ too_many: { count: 'number' } }) satisfies HoleKinds<typeof phrases>;
}
