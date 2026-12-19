import type { Announcement } from './announcer.ts';

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

const escape = (text: string) => text.replace(NOT_XML, '').replace(/[&<>"']/g, (character) => ENTITIES[character]!);

// Windows puede entregar el clic a la app y no al aviso: launch le dice de qué sala era.
export const toastXml = ({ roomId, title, body }: Announcement) =>
  `<toast launch="sala=${escape(roomId)}"><visual><binding template="ToastGeneric"><text>${escape(title)}</text><text>${escape(body)}</text></binding></visual></toast>`;

export const roomOf = (launch: string) => new URLSearchParams(launch).get('sala');
