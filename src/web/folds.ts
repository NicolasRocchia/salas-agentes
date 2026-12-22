import { isNoReplyNote, passedName } from '../shared/passes.ts';
import type { EventType, RoomEvent } from '../shared/types.ts';
import { isShown, type Receipt } from './notices.ts';

export type SetupKind = 'join' | 'leave' | 'repo' | 'role' | 'rules';

export interface Fold {
  start: number;
  // A dónde va el foco al abrirla: su primer mensaje o, en la preparación, su primer aviso.
  first: number;
  messages: number;
  names: string[];
  // Solo en una tanda de avisos de preparación: cuántos hay de cada clase.
  setup?: Partial<Record<SetupKind, number>>;
}

const MIN_MESSAGES = 3;
const MIN_SETUP = 3;
const NAMED_UP_TO = 3;
// Armar la sala: quién entra y sale, el repo y quién lo edita o lo lee, los roles y las reglas.
const SETUP: ReadonlySet<EventType> = new Set<SetupKind>(['join', 'leave', 'repo', 'role', 'rules']);

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

const isOwn = ({ type, author }: RoomEvent) => type === 'message' && author === 'human';

function keptBySummons(events: RoomEvent[], upTo: number): Set<number> {
  const kept = new Set<number>();
  let summoned = new Set<string>();
  let ends = new Map<string, { first: number; last: number }>();
  const close = () => {
    for (const { first, last } of ends.values()) kept.add(first).add(last);
    ends = new Map();
  };
  for (const event of events) {
    if (event.seq >= upTo) break;
    if (isOwn(event)) {
      close();
      // Ni una pregunta a ciegas ni los mensajes de versiones anteriores guardan a quién convocaron: valen las menciones y quien responde a ciegas.
      summoned = new Set(event.called.length > 0 ? event.called : event.mentions);
    } else if (event.type === 'message') {
      if (event.blind) summoned.add(event.author);
      if (summoned.has(event.author)) ends.set(event.author, { first: ends.get(event.author)?.first ?? event.seq, last: event.seq });
    }
  }
  close();
  return kept;
}

// Un turno cortado o interrumpido también termina en turn_end, y eso se tiene que ver.
const isQuietEnd = ({ type, body }: RoomEvent) =>
  type === 'turn_end' && (body === null || passedName(body) !== null || isNoReplyNote(body));

// Un recibo que trae una propuesta de commit o un pedido de corrida se tiene que ver, como antes se veían sus avisos.
const isLoud = (receipt: Receipt | undefined) => receipt !== undefined && (receipt.commit !== null || receipt.run !== null);

function goesInside(event: RoomEvent, kept: Set<number>, receipt: Receipt | undefined): boolean {
  if (event.blind) return false;
  if (event.type !== 'message') return (isQuietEnd(event) && !isLoud(receipt)) || event.document !== null;
  return event.author !== 'human' && event.ask === null && !event.mentions.includes('human') && !kept.has(event.seq);
}

export interface FoldOptions {
  receipts?: ReadonlyMap<number, Receipt>;
  // Avisos que tienen que seguir a la vista, como el ingreso de quien todavía espera la palabra.
  pinned?: ReadonlySet<number>;
}

export function foldsOf(
  events: RoomEvent[],
  notices: Map<number, string | null>,
  days: Map<number, number>,
  upTo: number,
  { receipts = new Map(), pinned = new Set() }: FoldOptions = {},
): Map<number, Fold> {
  const kept = keptBySummons(events, upTo);
  const folds = new Map<number, Fold>();
  let run: RoomEvent[] = [];
  let setup: RoomEvent[] = [];
  const close = () => {
    const messages = run.filter(({ type }) => type === 'message');
    if (messages.length >= MIN_MESSAGES) {
      const fold: Fold = {
        start: run[0]!.seq,
        first: messages[0]!.seq,
        messages: messages.length,
        names: [...new Set(messages.map(({ authorName }) => authorName))],
      };
      for (const { seq } of run) folds.set(seq, fold);
    }
    run = [];
    if (setup.length >= MIN_SETUP) {
      const counts: Fold['setup'] = {};
      for (const { type } of setup) counts[type as SetupKind] = (counts[type as SetupKind] ?? 0) + 1;
      const fold: Fold = { start: setup[0]!.seq, first: setup[0]!.seq, messages: 0, names: [], setup: counts };
      for (const { seq } of setup) folds.set(seq, fold);
    }
    setup = [];
  };
  for (const event of events) {
    if (event.seq >= upTo) break;
    if (!isShown(event, notices.get(event.seq), receipts.has(event.seq))) continue;
    if (days.has(event.seq)) close();
    const prepares = SETUP.has(event.type) && !pinned.has(event.seq);
    // Las dos clases de tanda no se mezclan: al empezar una, se cierra la otra.
    if (prepares ? run.length > 0 : setup.length > 0) close();
    if (prepares) setup.push(event);
    else if (goesInside(event, kept, receipts.get(event.seq))) run.push(event);
    else close();
  }
  close();
  return folds;
}

const count = (total: number | undefined, one: string, many: string): string[] =>
  total === undefined ? [] : [total === 1 ? one : `${total} ${many}`];

function describeSetup(setup: NonNullable<Fold['setup']>): string {
  const parts = [
    ...count(setup.join, '1 ingreso', 'ingresos'),
    ...count(setup.leave, '1 salida', 'salidas'),
    ...(setup.repo === undefined ? [] : ['el repo']),
    ...count(setup.role, '1 rol', 'roles'),
    ...(setup.rules === undefined ? [] : ['las reglas']),
  ];
  return `Preparación de la sala: ${listFormat.format(parts)}`;
}

export function describeFold({ messages, names, setup }: Fold): string {
  if (setup) return describeSetup(setup);
  const who = names.length <= NAMED_UP_TO ? listFormat.format(names) : 'agentes';
  return `${messages} mensajes de ${who}`;
}
