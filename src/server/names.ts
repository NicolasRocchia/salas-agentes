// El final descarta los paquetes de npm: @types/node no menciona a nadie.
const MENTION = /(?<![\p{L}\p{N}_@.\\-])@([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_-]|\/[\p{L}\p{N}])/gu;
const CODE = /(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;

export function nameKey(name: string): string {
  return name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export const withoutCode = (text: string) => text.replace(CODE, ' ');

export function mentionedKeys(text: string): string[] {
  return [...text.normalize('NFC').matchAll(MENTION)].map((match) => nameKey(match[1]!));
}
