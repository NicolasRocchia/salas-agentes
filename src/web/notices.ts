import { passedName, passesNote } from '../shared/passes.ts';
import type { RoomEvent } from '../shared/types.ts';

export function describeNotice({ type, authorName, body, document, readsRepo, raise }: RoomEvent): string | null {
  if (type === 'repo_edit' || type === 'ask_done') return null;
  if (type === 'raise_request') return `${authorName} propone mandar a la mesa: ${body}`;
  if (raise?.request === null) return `${authorName} mandó a la mesa: ${body}`;
  if (raise) return raise.edited ? `${authorName} mandó la propuesta a la mesa con cambios: ${body}` : `${authorName} mandó la propuesta a la mesa.`;
  if (type === 'join') return readsRepo ? `${authorName} entró a la sala. Puede leer el repo.` : `${authorName} entró a la sala`;
  if (!document) return body;
  const place = document.section === null ? 'el documento' : `la sección ${document.section}`;
  return `${authorName} editó ${place} · versión ${document.version}. ${body}`;
}

export function lastOwnSeq(events: RoomEvent[]): number {
  return events.findLast(({ type, author }) => type === 'message' && author === 'human')?.seq ?? 0;
}

const passOf = (event: RoomEvent): string | null => (event.type === 'turn_end' ? passedName(event.body) : null);

export const isShown = (event: RoomEvent, notice: string | null = describeNotice(event)): boolean =>
  event.type === 'message' ||
  event.type === 'error' ||
  event.repoFiles.length > 0 ||
  event.repoChanged.length > 0 ||
  Boolean(notice);

export function groupPasses(events: RoomEvent[]): Map<number, string | null> {
  const notices = new Map<number, string | null>();
  let run: { seq: number; name: string }[] = [];
  const close = () => {
    const names = [...new Set(run.map(({ name }) => name))];
    if (run.length > 1) {
      for (const { seq } of run) notices.set(seq, null);
      notices.set(run.at(-1)!.seq, passesNote(names));
    }
    run = [];
  };
  for (const event of events) {
    const name = passOf(event);
    if (name) run.push({ seq: event.seq, name });
    else if (isShown(event)) close();
  }
  close();
  return notices;
}
