import { formatsFor, languageOf, setDisplayLanguage } from '../formats.ts';
import { en } from './en.ts';
import { es } from './es.ts';
import { stretched } from './stretched.ts';
import { written, type Shape, type Written } from './write.ts';

export type Texts = Written<typeof es>;

// tag es el idioma en que están escritos los textos: de él salen los plurales, las listas y las fechas con palabras.
export const LANGUAGES = {
  es: { tag: 'es-AR', catalog: es },
  en: { tag: 'en', catalog: en },
  // De prueba: marca y alarga cada texto, para ver en pantalla lo que no entra y lo que quedó fuera del catálogo.
  prueba: { tag: 'es-AR', catalog: stretched<Shape<typeof es>>(es) },
} satisfies Record<string, { tag: string; catalog: Shape<typeof es> }>;

export type Language = keyof typeof LANGUAGES;

// El de prueba no entra: solo sirve para mirar la pantalla.
export const INSTALLABLE = ['es', 'en'] as const satisfies readonly Language[];
export type InstallLanguage = (typeof INSTALLABLE)[number];
// Un idioma a medio traducir es instalable, para probarlo, pero no se ofrece.
export const OFFERED: readonly InstallLanguage[] = ['es', 'en'];
// En este está lo que una base guardó antes de que las instalaciones tuvieran idioma.
export const ORIGINAL: InstallLanguage = 'es';

let current: Language = 'es';
const ready = new Map<Language, Texts>();
const listeners = new Set<() => void>();

export const isLanguage = (value: unknown): value is Language => typeof value === 'string' && Object.hasOwn(LANGUAGES, value);

export const documentLanguage = (): string => languageOf(LANGUAGES[current].tag);

export const currentLanguage = (): Language => current;

export function textsOf(language: Language): Texts {
  let found = ready.get(language);
  if (!found) {
    const { tag, catalog } = LANGUAGES[language];
    found = written<typeof es>(catalog, formatsFor(tag));
    ready.set(language, found);
  }
  return found;
}

export const texts = (): Texts => textsOf(current);

function spokenIn(tag: string): string | null {
  try {
    return languageOf(tag);
  } catch {
    return null;
  }
}

export function suggestedLanguage(preferred: readonly string[], offered: readonly InstallLanguage[]): InstallLanguage | undefined {
  for (const spoken of preferred.map(spokenIn)) {
    const found = offered.find((language) => languageOf(LANGUAGES[language].tag) === spoken);
    if (found) return found;
  }
  return offered.find((language) => language === 'en') ?? offered[0];
}

export function setLanguage(next: Language): void {
  if (next === current) return;
  current = next;
  setDisplayLanguage(LANGUAGES[next].tag);
  const failed: unknown[] = [];
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      failed.push(error);
    }
  }
  if (failed.length > 0) throw new AggregateError(failed, 'Falló quien sigue al idioma.');
}

export function onLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
