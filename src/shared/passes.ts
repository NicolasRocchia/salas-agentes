const PASS_ENDING = ' pasó: no tiene nada que agregar.';
const NO_REPLY_ENDING = ' terminó su turno sin responder.';

export const passNote = (name: string): string => `${name}${PASS_ENDING}`;
export const noReplyNote = (name: string): string => `${name}${NO_REPLY_ENDING}`;
export const isNoReplyNote = (body: string | null): boolean => body?.endsWith(NO_REPLY_ENDING) === true;

export function passedName(body: string | null): string | null {
  if (!body?.endsWith(PASS_ENDING)) return null;
  return body.slice(0, -PASS_ENDING.length) || null;
}

export function passesNote(names: string[]): string {
  if (names.length === 1) return passNote(names[0]!);
  return `${names.slice(0, -1).join(', ')} y ${names.at(-1)} pasaron: no tienen nada que agregar.`;
}
