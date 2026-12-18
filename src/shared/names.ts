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

export function mentionParts(text: string): { text: string; key?: string }[] {
  if (!text.includes('@')) return [{ text }];
  const whole = text.normalize('NFC');
  const parts: { text: string; key?: string }[] = [];
  let from = 0;
  for (const match of whole.matchAll(MENTION)) {
    if (match.index > from) parts.push({ text: whole.slice(from, match.index) });
    parts.push({ text: match[0], key: nameKey(match[1]!) });
    from = match.index + match[0].length;
  }
  if (from < whole.length) parts.push({ text: whole.slice(from) });
  return parts;
}
