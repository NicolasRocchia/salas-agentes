// Así terminan estos dos avisos en lo que se guardó antes de que llevaran su dato. No siguen a la frase del catálogo: lo guardado no cambia.
const PASS_ENDING = ' pasó: no tiene nada que agregar.';
const NO_REPLY_ENDING = ' terminó su turno sin responder.';

export const isNoReplyNote = (body: string | null): boolean => body?.endsWith(NO_REPLY_ENDING) === true;

export function passedName(body: string | null): string | null {
  if (!body?.endsWith(PASS_ENDING)) return null;
  return body.slice(0, -PASS_ENDING.length) || null;
}
