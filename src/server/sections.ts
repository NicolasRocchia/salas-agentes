import { RequestError } from './errors.ts';
import { nameKey } from '../shared/names.ts';

export const MAX_DOCUMENT_CHARS = 100_000;
const MAX_TITLE_CHARS = 120;

const HEADING = /^ {0,3}##[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export interface Section {
  // null es lo que está antes del primer título.
  title: string | null;
  // Incluye la línea del título: unir los textos devuelve el documento.
  text: string;
}

export const sectionKey = (title: string | null) => (title === null ? '' : nameKey(title));

export const sameText = (one: string, other: string) => one.trimEnd() === other.trimEnd();

export const bodyOf = ({ title, text }: Section) =>
  (title === null ? text : text.slice(text.indexOf('\n') + 1 || text.length))
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd();

export const normalizeText = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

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

export function validateDocument(content: string): Section[] {
  if (content.length > MAX_DOCUMENT_CHARS) {
    throw new RequestError(400, `El documento pasa el máximo de ${MAX_DOCUMENT_CHARS.toLocaleString('es-AR')} caracteres.`);
  }
  if (content.includes('\0')) throw new RequestError(400, 'El documento no es texto.');
  const { sections, unclosedFence } = parseSections(content);
  if (unclosedFence) throw new RequestError(400, 'Hay un bloque de código sin cerrar.');
  const seen = new Set<string>();
  for (const { title } of sections) {
    const key = sectionKey(title);
    if (seen.has(key)) throw new RequestError(400, `Hay dos secciones llamadas "${title}".`);
    seen.add(key);
  }
  return sections;
}

function cleanTitle(raw: string): string {
  const title = raw.trim().replace(/^##[ \t]+/, '').normalize('NFC');
  const valid =
    title.length <= MAX_TITLE_CHARS && !/\p{Cc}/u.test(title) && nameKey(title) !== '' && HEADING.exec(`## ${title}`)?.[1] === title;
  if (!valid) throw new RequestError(400, `El título va en una sola línea, sin ## y con hasta ${MAX_TITLE_CHARS} caracteres.`);
  return title;
}

function cleanBody(title: string, raw: string): string {
  const { sections, unclosedFence } = parseSections(normalizeText(raw));
  if (unclosedFence) throw new RequestError(400, 'Hay un bloque de código sin cerrar.');
  const [first] = sections;
  const repeatsTitle = first && first.title !== null && sectionKey(first.title) === sectionKey(title);
  if (!first || sections.length > 1 || (first.title !== null && !repeatsTitle)) {
    throw new RequestError(400, 'content lleva una sola sección, sin otros títulos ##. Para subtítulos usá ###.');
  }
  const body = bodyOf(first);
  if (body === '') throw new RequestError(400, 'La sección quedaría vacía. Solo la persona puede borrar secciones.');
  return body;
}

export function replaceSection(content: string, rawTitle: string, rawBody: string): string {
  const title = cleanTitle(rawTitle);
  const body = cleanBody(title, rawBody);
  const { sections } = parseSections(content);
  const index = sections.findIndex((section) => section.title !== null && sectionKey(section.title) === sectionKey(title));
  if (index === -1) {
    const before = content.trimEnd();
    return `${before}${before && '\n\n'}## ${title}\n\n${body}\n`;
  }
  const isLast = index === sections.length - 1;
  const current = sections[index]!;
  if (bodyOf(current) === body) return content;
  return sections
    .map((section, position) =>
      position === index ? `## ${current.title}\n\n${body}\n${isLast ? '' : '\n'}` : section.text,
    )
    .join('');
}
