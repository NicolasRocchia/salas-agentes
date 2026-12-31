import { DatabaseSync } from 'node:sqlite';
import { INSTALLABLE, OFFERED, setLanguage, textsOf, type InstallLanguage } from '../shared/texts/index.ts';
import { HUMAN_ID, transaction } from './db.ts';

export type ChooseLanguage = (offered: readonly InstallLanguage[]) => InstallLanguage | null | Promise<InstallLanguage | null>;

const CHOICE_VARIABLE = 'SALAS_IDIOMA';
const OFFER_VARIABLE = 'SALAS_IDIOMAS_OFRECIDOS';

const inEach = (languages: readonly InstallLanguage[], say: (language: InstallLanguage) => string) => languages.map(say).join('\n');

export class LanguageNotChosen extends Error {
  constructor(offered: readonly InstallLanguage[]) {
    super(inEach(offered, (language) => textsOf(language).installation.missing({ setting: `${CHOICE_VARIABLE}=${language}` })));
  }
}

const isInstallable = (value: unknown): value is InstallLanguage => INSTALLABLE.some((language) => language === value);

function savedIn(db: DatabaseSync): InstallLanguage | null {
  const row = db.prepare("SELECT value FROM settings WHERE name = 'language'").get();
  if (!row) return null;
  // No se pisa: lo eligió alguien, con una versión que sí lo traía.
  if (!isInstallable(row.value)) throw new Error(inEach(INSTALLABLE, (language) => textsOf(language).installation.unknown));
  return row.value;
}

// Para probar un idioma antes de ofrecérselo a todos.
export function offeredLanguages(listed = process.env[OFFER_VARIABLE]): readonly InstallLanguage[] {
  const wanted = new Set(listed?.split(',').map((name) => name.trim()));
  const found = INSTALLABLE.filter((language) => wanted.has(language));
  return found.length > 0 ? found : OFFERED;
}

export const languageFromEnvironment: ChooseLanguage = (offered) => offered.find((language) => language === process.env[CHOICE_VARIABLE]) ?? null;

export async function settleLanguage(db: DatabaseSync, choose: ChooseLanguage = () => null, offered = offeredLanguages()): Promise<InstallLanguage> {
  const saved = savedIn(db);
  if (saved) return saved;
  const chosen = offered.length === 1 ? offered[0] : await choose(offered);
  if (!chosen || !offered.includes(chosen)) throw new LanguageNotChosen(offered);
  // Mientras se elegía pudo guardar otro proceso: vale lo que quedó en la base.
  return transaction(db, () => {
    const { changes } = db.prepare("INSERT OR IGNORE INTO settings (name, value) VALUES ('language', ?)").run(chosen);
    if (changes) db.prepare('UPDATE agents SET name = ? WHERE id = ?').run(textsOf(chosen).installation.person, HUMAN_ID);
    return savedIn(db)!;
  });
}

// Va antes de crear nada que escriba: lo que el proceso diga desde acá sale en el idioma de la instalación.
export async function adoptLanguage(db: DatabaseSync, choose?: ChooseLanguage, offered?: readonly InstallLanguage[]): Promise<InstallLanguage> {
  const language = await settleLanguage(db, choose, offered);
  setLanguage(language);
  return language;
}

// Para decir en su idioma por qué Salas no abre. No crea la base ni la migra: eso le toca a quien ya comprobó que no hay otra copia abierta.
export function adoptSavedLanguage(path: string): void {
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const saved = savedIn(db);
      if (saved) setLanguage(saved);
    } finally {
      db.close();
    }
  } catch {
    // Todavía no hay base, es anterior a la preferencia o no se puede leer: si algo falla, el arranque lo dice en el idioma original.
  }
}
