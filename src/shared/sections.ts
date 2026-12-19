import { nameKey } from './names.ts';

export const HEADING = /^ {0,3}##[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export interface Section {
  // null es lo que está antes del primer título.
  title: string | null;
  // Incluye la línea del título: unir los textos devuelve el documento.
  text: string;
}

export const sectionKey = (title: string | null) => (title === null ? '' : nameKey(title));

export function parseSections(content: string): { sections: Section[]; unclosedFence: boolean } {
  const sections: Section[] = [{ title: null, text: '' }];
  let fence: string | null = null;
  for (const line of content.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const plain = line.replace(/\n$/, '');
    const [, marks, rest] = FENCE.exec(plain) ?? [];
    if (fence !== null) {
      if (marks?.startsWith(fence) && rest!.trim() === '') fence = null;
    } else if (marks && !(marks[0] === '`' && rest!.includes('`'))) {
      fence = marks;
    } else {
      const title = HEADING.exec(plain)?.[1]?.trim();
      if (title) sections.push({ title, text: '' });
    }
    sections.at(-1)!.text += line;
  }
  if (sections[0]!.text.trim() === '') sections.shift();
  return { sections, unclosedFence: fence !== null };
}

// Solo lo que Markdown toma seguro por una definición: cualquier otra cosa quedaría a la vista en todas las secciones.
const LINK_DEFINITION =
  /^ {0,3}\[(?!\^|\s*\])[^\\[\]\n]+\]:[ \t]*(?:<https?:\/\/[^\s<>]+>|https?:\/\/[^\s<>()]+)(?:[ \t]+(?:"[^"\\\n]*"|'[^'\\\n]*'))?[ \t]*$/gim;

export const linkDefinitions = (content: string) => (content.match(LINK_DEFINITION) ?? []).join('\n');

// Los renglones en blanco del comienzo no forman una sección, pero ocupan lugar en el texto.
const startOf = (content: string, sections: Section[]) => content.length - sections.reduce((total, { text }) => total + text.length, 0);

export function offsetOf(content: string, title: string | null): number {
  const { sections } = parseSections(content);
  let offset = startOf(content, sections);
  for (const section of sections) {
    if (sectionKey(section.title) === sectionKey(title)) return offset;
    offset += section.text.length;
  }
  return 0;
}

export function titleAt(content: string, offset: number): string | null {
  const { sections } = parseSections(content);
  let end = startOf(content, sections);
  return (sections.find(({ text }) => (end += text.length) > offset) ?? sections.at(-1))?.title ?? null;
}
