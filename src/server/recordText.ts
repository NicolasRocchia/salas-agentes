import { formatsFor, REGION, type Formats } from '../shared/formats.ts';
import type { RecordNotice } from '../shared/recordNotice.ts';
import { currentLanguage, LANGUAGES, texts } from '../shared/texts/index.ts';

// Las frases se piden al escribir y no al cargar el módulo: el idioma se resuelve después, al arrancar.
export const record = () => texts().record;

export const formats = (): Formats => formatsFor(LANGUAGES[currentLanguage()].tag, REGION);

// Cada parte es una oración entera. El espacio entre dos vale para los idiomas que las separan así.
export const sentences = (...told: (string | false | undefined)[]): string => told.filter(Boolean).join(' ');

export function recordText(notice: RecordNotice): string {
  const { turn, commit } = record();
  switch (notice.code) {
    case 'turn_passed':
      return turn.passed({ name: notice.name });
    case 'turn_unanswered':
      return turn.unanswered({ name: notice.name });
    case 'commit_requested':
      return commit.requested({ name: notice.name, message: notice.message });
  }
}
