import type { EventType } from './types.ts';

// Un código no cambia nunca de valores, porque lo guardado no se puede corregir: si hace falta otro dato, es otro código.
const NOTICES = {
  turn_passed: { on: 'turn_end', values: ['name'] },
  turn_unanswered: { on: 'turn_end', values: ['name'] },
  commit_requested: { on: 'commit_request', values: ['name', 'message'] },
} as const satisfies Record<string, { on: EventType; values: readonly string[] }>;

type Code = keyof typeof NOTICES;

export type RecordNotice = { [C in Code]: { code: C } & Record<(typeof NOTICES)[C]['values'][number], string> }[Code];

// Lo que no se reconoce se descarta y quien lo muestra usa el texto guardado: puede haberlo escrito una versión más nueva.
export function asRecordNotice(type: EventType, raw: unknown): RecordNotice | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const found = raw as Record<string, unknown>;
  const { code } = found;
  if (typeof code !== 'string' || !Object.hasOwn(NOTICES, code)) return undefined;
  const { on, values } = NOTICES[code as Code];
  if (on !== type || !values.every((value) => typeof found[value] === 'string' && found[value] !== '')) return undefined;
  return { code, ...Object.fromEntries(values.map((value) => [value, found[value]])) } as RecordNotice;
}
