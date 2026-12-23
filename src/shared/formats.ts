// Lo que queda en el registro y lo que leen los agentes va siempre en este idioma, aunque la app se muestre en otro.
const RECORD_LOCALE = 'es-AR';
// Quien usa la app tiene las costumbres de una sola región por ahora, elija el idioma que elija.
const DISPLAY_REGION = 'es-AR';

// none es el cero exacto en cualquier idioma. No es zero, una categoría que solo algunos idiomas distinguen.
export type PluralForms = { readonly other: string; readonly none?: string } & { readonly [Category in Intl.LDMLPluralRule]?: string };

export const languageOf = (tag: string): string => new Intl.Locale(tag).language;

// Lo que lleva palabras sale del idioma y lo que es solo números, de la región: elegir otro idioma no cambia el orden de día y mes.
function build(language: string, region: string) {
  const list = new Intl.ListFormat(language, { type: 'conjunction' });
  const rules = new Intl.PluralRules(language);
  const number = (locale: string, options?: Intl.NumberFormatOptions) => {
    const format = new Intl.NumberFormat(locale, options);
    return (value: number) => format.format(value);
  };
  const unit = (name: 'second' | 'minute', maximumFractionDigits: number) =>
    number(language, { style: 'unit', unit: name, unitDisplay: 'long', maximumFractionDigits });
  const date = (locale: string, options: Intl.DateTimeFormatOptions) => {
    const format = new Intl.DateTimeFormat(locale, options);
    return (moment: number | Date) => format.format(moment);
  };
  const spanish = languageOf(language) === 'es';
  // En español el día de la semana va sin coma: «lunes 21 de diciembre».
  const namedDay = (options: Intl.DateTimeFormatOptions) => {
    const format = date(language, options);
    return spanish ? (moment: number | Date) => format(moment).replace(',', '') : format;
  };
  return {
    list: (items: Iterable<string>) => list.format(items),
    plural: (count: number, forms: PluralForms) => (count === 0 && forms.none !== undefined ? forms.none : (forms[rules.select(count)] ?? forms.other)),
    number: number(region),
    seconds: unit('second', 0),
    minutes: unit('minute', 1),
    day: namedDay({ weekday: 'long', day: 'numeric', month: 'long' }),
    dayWithYear: namedDay({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    shortDay: date(region, { day: 'numeric', month: 'numeric' }),
    shortDayWithYear: date(region, { day: 'numeric', month: 'numeric', year: 'numeric' }),
    time: date(region, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    dateTime: date(region, { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' }),
  };
}

export type Formats = ReturnType<typeof build>;

const built = new Map<string, Formats>();

export function formatsFor(language: string, region = language): Formats {
  const key = `${language} ${region}`;
  let formats = built.get(key);
  if (!formats) {
    formats = build(language, region);
    built.set(key, formats);
  }
  return formats;
}

export const recordFormats = formatsFor(RECORD_LOCALE);

let displayLanguage = RECORD_LOCALE;

// Lo llama solo setLanguage, que cambia a la vez los textos: así no quedan en un idioma y los formatos en otro.
export function setDisplayLanguage(language: string): void {
  displayLanguage = language;
}

// La pantalla y el escritorio los piden cada vez que muestran algo: así siguen al idioma elegido sin tocar a quien los usa.
export const displayFormats = (): Formats => formatsFor(displayLanguage, DISPLAY_REGION);
