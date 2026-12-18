// El final descarta los paquetes de npm: @types/node no menciona a nadie.
const MENTION = /(?<![\p{L}\p{N}_@.\\-])@([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_-]|\/[\p{L}\p{N}])/gu;
const SPAN = /(?<![`\\])(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const QUOTE = /^(?: {0,3}> ?)+/;

export function nameKey(name: string): string {
  return name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

// Cercos y tramos entre acentos graves. Un bloque solo indentado no se reconoce: ahí una mención sigue contando.
export function withoutCode(text: string): string {
  let fence: { mark: string; quoted: boolean } | null = null;
  const lines = text.replaceAll('\r\n', '\n').split('\n').map((line) => {
    const quoted = QUOTE.test(line);
    const inner = line.replace(QUOTE, '');
    const mark = FENCE.exec(inner)?.[1];
    if (fence && fence.quoted && !quoted) fence = null;
    if (fence) {
      if (mark && mark[0] === fence.mark[0] && mark.length >= fence.mark.length && inner.trim() === mark) fence = null;
      return '';
    }
    if (!mark || (mark[0] === '`' && inner.slice(inner.indexOf(mark) + mark.length).includes('`'))) return line;
    fence = { mark, quoted };
    return '';
  });
  return lines.join('\n').replace(SPAN, ' ');
}

export function mentionedKeys(text: string): string[] {
  return [...withoutCode(text.normalize('NFC')).matchAll(MENTION)].map((match) => nameKey(match[1]!));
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
