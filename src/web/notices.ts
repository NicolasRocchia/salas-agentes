import { isNoReplyNote, passedName } from '../shared/passes.ts';
import { texts, type Texts } from '../shared/texts/index.ts';
import type { RoomEvent } from '../shared/types.ts';

export function describeNotice({ type, authorName: name, body, document, readsRepo, raise }: RoomEvent): string | null {
  if (type === 'repo_edit' || type === 'ask_done') return null;
  const t = texts().chat.notices;
  const text = body ?? '';
  if (type === 'raise_request') return t.raiseRequest({ name, text });
  if (raise?.request === null) return t.raiseSent({ name, text });
  if (raise) return raise.edited ? t.raiseSentEdited({ name, text }) : t.raiseSentAsIs({ name });
  if (type === 'join') return readsRepo ? t.joinedReadsRepo({ name }) : t.joined({ name });
  if (!document) return body;
  const { section, version } = document;
  return section === null ? t.docEdited({ name, version, note: text }) : t.sectionEdited({ name, section, version, note: text });
}

export function lastOwnSeq(events: RoomEvent[]): number {
  return events.findLast(({ type, author }) => type === 'message' && author === 'human')?.seq ?? 0;
}

// Lo guardado antes de que los avisos trajeran sus datos solo tiene la frase, y se sigue leyendo por ella.
export function passOf({ type, body, notice }: RoomEvent): string | null {
  if (notice) return notice.code === 'turn_passed' ? notice.name : null;
  return type === 'turn_end' ? passedName(body) : null;
}

export function isUnanswered({ type, body, notice }: RoomEvent): boolean {
  if (notice) return notice.code === 'turn_unanswered';
  return type === 'turn_end' && isNoReplyNote(body);
}

export const isShown = (event: RoomEvent, notice: string | null = describeNotice(event), receipt = false): boolean =>
  event.type === 'message' ||
  event.type === 'error' ||
  event.repoFiles.length > 0 ||
  event.repoChanged.length > 0 ||
  receipt ||
  Boolean(notice);

type NoticeTexts = Texts['chat']['notices'];

export function groupPasses(events: RoomEvent[], t: NoticeTexts = texts().chat.notices): Map<number, string | null> {
  const notices = new Map<number, string | null>();
  let run: { seq: number; name: string }[] = [];
  const close = () => {
    const names = [...new Set(run.map(({ name }) => name))];
    if (run.length > 1) {
      for (const { seq } of run) notices.set(seq, null);
      notices.set(run.at(-1)!.seq, t.passed({ names, count: names.length }));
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

// Lo que un agente hizo con el repo en un turno, junto en un renglón debajo de su mensaje.
export interface Receipt {
  agentId: string | null;
  // Con qué nombre escribió en ese turno: después pudo irse de la sala.
  name: string | null;
  read: string[];
  changed: string[];
  // El mensaje de commit que propuso y el pedido de corrida, como quedaron en el registro.
  commit: string | null;
  run: string | null;
  // Su mensaje de ese turno, mientras sea lo último que se ve antes del recibo.
  attachedTo: number | null;
}

// Pegado a su mensaje no hace falta repetir quién fue. Si ese mensaje quedó dentro de una tanda plegada, sí.
export const isAttached = ({ attachedTo }: Pick<Receipt, 'attachedTo'>, isAway: (seq: number) => boolean): boolean =>
  attachedTo !== null && !isAway(attachedTo);

const REQUESTS = new Set(['commit_request', 'run_request']);

// Sin sus datos, el aviso dice quién lo propuso, una línea en blanco y el mensaje.
function commitMessage({ body, notice }: RoomEvent): string | null {
  if (notice?.code === 'commit_requested') return notice.message;
  return body ? body.slice(body.indexOf('\n\n') + 1).trim() : null;
}

// El último pedido de cada clase de un turno cerrado pasa al recibo y deja de verse suelto. Siguen como avisos los
// anteriores, que la persona pudo responder, los de un turno en curso y los de quien se conectó por su cuenta, que no tiene turnos.
export function receiptsOf(events: RoomEvent[]): { receipts: Map<number, Receipt>; absorbed: Set<number> } {
  const receipts = new Map<number, Receipt>();
  const absorbed = new Set<number>();
  let open: { id: string; agentId: string; name: string | null; requests: RoomEvent[]; attachedTo: number | null } | null = null;
  for (const event of events) {
    const { type, turn, author } = event;
    if (type === 'turn_start') {
      open = turn && { id: turn.id, agentId: turn.agentId, name: null, requests: [], attachedTo: null };
      continue;
    }
    if (type === 'turn_end') {
      const mine = open !== null && turn?.id === open.id ? open : null;
      if (mine) open = null;
      const requests = mine?.requests ?? [];
      if (event.repoFiles.length === 0 && event.repoChanged.length === 0 && requests.length === 0) continue;
      const last = (wanted: string) => requests.findLast((request) => request.type === wanted);
      const commit = last('commit_request');
      const run = last('run_request');
      for (const request of [commit, run]) if (request) absorbed.add(request.seq);
      receipts.set(event.seq, {
        agentId: turn?.agentId ?? null,
        name: mine?.name ?? null,
        read: event.repoFiles,
        changed: event.repoChanged,
        commit: commit ? commitMessage(commit) : null,
        run: run?.body ?? null,
        attachedTo: mine?.attachedTo ?? null,
      });
      continue;
    }
    if (!open) continue;
    if (author === open.agentId) open.name = event.authorName;
    if (author === open.agentId && REQUESTS.has(type)) open.requests.push(event);
    else if (type === 'message' && author === open.agentId) open.attachedTo = event.seq;
    else if (isShown(event)) open.attachedTo = null;
  }
  return { receipts, absorbed };
}

export function describeReceipt({ read, changed, commit, run }: Pick<Receipt, 'read' | 'changed' | 'commit' | 'run'>): string[] {
  const t = texts().chat.receipt;
  return [
    ...(read.length > 0 ? [t.read({ count: read.length })] : []),
    ...(changed.length > 0 ? [t.changed({ count: changed.length })] : []),
    ...(commit !== null ? [t.commit] : []),
    ...(run !== null ? [t.run] : []),
  ];
}

// Los avisos de la charla, como se ven: los pases juntos y los pedidos de cada turno dentro de su recibo.
export function noticesOf(
  events: RoomEvent[],
  t: NoticeTexts = texts().chat.notices,
): { notices: Map<number, string | null>; receipts: Map<number, Receipt> } {
  const notices = groupPasses(events, t);
  const { receipts, absorbed } = receiptsOf(events);
  for (const seq of absorbed) notices.set(seq, null);
  return { notices, receipts };
}
