const MENTION = /(?<![\p{L}\p{N}_@.-])@([\p{L}\p{N}_-]+)/gu;

export function nameKey(name: string): string {
  return name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function mentionedKeys(text: string): string[] {
  return [...text.normalize('NFC').matchAll(MENTION)].map((match) => nameKey(match[1]!));
}
