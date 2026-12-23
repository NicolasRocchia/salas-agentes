// Lo que queda en el registro y lo que leen los agentes va siempre en este idioma, aunque la app se muestre en otro.
const RECORD_LOCALE = 'es-AR';

function build(locale: string) {
  const list = new Intl.ListFormat(locale, { type: 'conjunction' });
  const number = (options?: Intl.NumberFormatOptions) => {
    const format = new Intl.NumberFormat(locale, options);
    return (value: number) => format.format(value);
  };
  const unit = (name: 'second' | 'minute', maximumFractionDigits: number) =>
    number({ style: 'unit', unit: name, unitDisplay: 'long', maximumFractionDigits });
  const date = (options: Intl.DateTimeFormatOptions) => {
    const format = new Intl.DateTimeFormat(locale, options);
    return (moment: number | Date) => format.format(moment);
  };
  const spanish = new Intl.Locale(locale).language === 'es';
  // En español el día de la semana va sin coma: «lunes 21 de diciembre».
  const namedDay = (options: Intl.DateTimeFormatOptions) => {
    const format = date(options);
    return spanish ? (moment: number | Date) => format(moment).replace(',', '') : format;
  };
  return {
    list: (items: Iterable<string>) => list.format(items),
    number: number(),
    seconds: unit('second', 0),
    minutes: unit('minute', 1),
    day: namedDay({ weekday: 'long', day: 'numeric', month: 'long' }),
    dayWithYear: namedDay({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    shortDay: date({ day: 'numeric', month: 'numeric' }),
    shortDayWithYear: date({ day: 'numeric', month: 'numeric', year: 'numeric' }),
    time: date({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    dateTime: date({ dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' }),
  };
}

export type Formats = ReturnType<typeof build>;

const built = new Map<string, Formats>();

export function formatsFor(locale: string): Formats {
  let formats = built.get(locale);
  if (!formats) {
    formats = build(locale);
    built.set(locale, formats);
  }
  return formats;
}

export const recordFormats = formatsFor(RECORD_LOCALE);

// La pantalla y el escritorio los piden cada vez que muestran algo: así el idioma se va a poder elegir sin tocar a quien los usa.
export const displayFormats = (): Formats => recordFormats;
