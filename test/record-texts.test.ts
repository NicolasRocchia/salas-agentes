import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formats, recordText, sentences } from '../src/server/recordText.ts';
import { recordFormats } from '../src/shared/formats.ts';
import type { RecordNotice } from '../src/shared/recordNotice.ts';
import { es } from '../src/shared/texts/es.ts';
import { setLanguage, textsOf, type InstallLanguage } from '../src/shared/texts/index.ts';
import { isForms, type Catalog, type Message } from '../src/shared/texts/write.ts';

const phrasesIn = (node: Message | Catalog, path = ''): string[] =>
  typeof node === 'string' || isForms(node) ? [path] : Object.entries(node).flatMap(([key, child]) => phrasesIn(child, path ? `${path}.${key}` : key));

function written(language: InstallLanguage): Record<string, string | string[]> {
  const { turn, commit } = textsOf(language).record;
  return {
    'turn.muted': [turn.muted({ names: ['Ana'], count: 1 }), turn.muted({ names: ['Ana', 'Beto', 'Caro'], count: 3 })],
    'turn.passed': turn.passed({ name: 'Ana' }),
    'turn.unanswered': turn.unanswered({ name: 'Ana' }),
    'turn.skipped': turn.skipped({ name: 'Ana' }),
    'turn.repo': turn.repo({ name: 'Ana' }),
    'turn.closing': turn.closing({ name: 'Ana' }),
    'turn.inactive': turn.inactive({ name: 'Ana', limit: '5 min' }),
    'turn.failed': turn.failed({ name: 'Ana' }),
    'turn.kept': turn.kept,
    'turn.internal': turn.internal({ name: 'Ana' }),
    'commit.requested': commit.requested({ name: 'Ana', message: 'fix: un título\n\nY un cuerpo.' }),
  };
}

test('cada frase del registro queda fija, entera, en español y en inglés', () => {
  assert.deepEqual(Object.keys(written('es')), phrasesIn(es.record), 'Una frase nueva del registro se suma acá, en los dos idiomas.');
  assert.deepEqual(written('es'), {
    'turn.muted': ['Ana está en silencio: no va a responder.', 'Ana, Beto y Caro están en silencio: no van a responder.'],
    'turn.passed': 'Ana pasó: no tiene nada que agregar.',
    'turn.unanswered': 'Ana terminó su turno sin responder.',
    'turn.skipped': 'Cortaste el turno de Ana.',
    'turn.repo': 'El turno de Ana se cortó porque cambió el acceso al repo. Si lo volvés a mencionar, sigue.',
    'turn.closing': 'El turno de Ana se interrumpió porque la app se cerró.',
    'turn.inactive': 'Corté el turno de Ana: pasó 5 min sin dar señales de vida. Si lo volvés a mencionar, retoma la charla.',
    'turn.failed': 'Ana no pudo responder.',
    'turn.kept': 'Lo que ya había editado quedó guardado.',
    'turn.internal': 'No se pudo completar el turno de Ana por un error interno.',
    'commit.requested': 'Ana propuso commitear los cambios con este mensaje:\n\nfix: un título\n\nY un cuerpo.',
  });
  assert.deepEqual(written('en'), {
    'turn.muted': ["Ana is muted: it won't answer.", "Ana, Beto, and Caro are muted: they won't answer."],
    'turn.passed': 'Ana passed: nothing to add.',
    'turn.unanswered': 'Ana ended its turn without answering.',
    'turn.skipped': "You skipped Ana's turn.",
    'turn.repo': "Ana's turn was cut short because access to the repo changed. Mention the agent again and it continues.",
    'turn.closing': "Ana's turn was interrupted because the app closed.",
    'turn.inactive': "Ana's turn was cut short after 5 min with no sign of activity. Mention the agent again and it picks up the conversation.",
    'turn.failed': "Ana couldn't answer.",
    'turn.kept': 'The edits already made in this turn were saved.',
    'turn.internal': "Ana's turn couldn't be completed because of an internal error.",
    'commit.requested': 'Ana proposed committing the changes with this message:\n\nfix: un título\n\nY un cuerpo.',
  });
});

test('un pase dice lo mismo en el registro que en el aviso con que la pantalla junta varios seguidos', () => {
  for (const language of ['es', 'en'] as const) {
    const { record, chat } = textsOf(language);
    assert.equal(chat.notices.passed({ names: ['Ana'], count: 1 }), record.turn.passed({ name: 'Ana' }), language);
  }
});

test('las oraciones de un aviso van una detrás de otra, y la que falta no deja su espacio', () => {
  assert.equal(sentences('Uno.'), 'Uno.');
  assert.equal(sentences('Uno.', 'Dos.', 'Tres.'), 'Uno. Dos. Tres.');
  assert.equal(sentences('Uno.', false, undefined, '', 'Dos.'), 'Uno. Dos.');
});

test('lo que el registro escribe fuera de una frase sale en el idioma de la instalación, con los números de la única región', (t) => {
  t.after(() => setLanguage('es'));
  const shown = () => [formats().seconds(1), formats().seconds(12), formats().minutes(1.5), formats().minutes(10), formats().number(200_000)];
  assert.equal(formats(), recordFormats, 'En español son los mismos formatos que usa lo que todavía no pasó.');
  assert.deepEqual(shown(), ['1 segundo', '12 segundos', '1,5 minutos', '10 minutos', '200.000']);
  setLanguage('en');
  assert.deepEqual(shown(), ['1 second', '12 seconds', '1.5 minutes', '10 minutes', '200.000']);
});

test('el texto de un aviso con dato sale de sus datos, en el idioma de la instalación', (t) => {
  t.after(() => setLanguage('es'));
  const notices: RecordNotice[] = [
    { code: 'turn_passed', name: 'Ana' },
    { code: 'turn_unanswered', name: 'Ana' },
    { code: 'commit_requested', name: 'Ana', message: 'fix: un título' },
  ];
  assert.deepEqual(notices.map(recordText), [
    'Ana pasó: no tiene nada que agregar.',
    'Ana terminó su turno sin responder.',
    'Ana propuso commitear los cambios con este mensaje:\n\nfix: un título',
  ]);
  setLanguage('en');
  assert.deepEqual(notices.map(recordText), [
    'Ana passed: nothing to add.',
    'Ana ended its turn without answering.',
    'Ana proposed committing the changes with this message:\n\nfix: un título',
  ]);
});
