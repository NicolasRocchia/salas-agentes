import { texts } from '../shared/texts/index.ts';
import type { Room, Run } from '../shared/types.ts';
import { describeAgo } from './presence.ts';

// Pasado este rato sin novedades, los cambios que no estaban listos vuelven a esperar a la persona: quien edita pudo irse.
const PREPARING_MS = 15 * 60_000;

export interface OpenAsk {
  seq: number;
  agentId: string;
  name: string;
  text: string;
  at: string;
}

export interface YourTurn {
  run: Run | null;
  asks: OpenAsk[];
  raises: OpenAsk[];
  files: number;
  // Los dio por listos quien edita.
  ready: boolean;
  // Los que no esperan a la persona porque quien edita avisó que no están listos.
  preparing: number;
}

const isPreparing = (mark: Room['changesMark'], now: number): boolean =>
  mark?.state === 'preparing' && now - Date.parse(mark.at) < PREPARING_MS;

type Waiting = Pick<Room, 'archived' | 'asks' | 'raises' | 'participants' | 'pendingChanges' | 'changesMark' | 'editor' | 'turn' | 'run'>;

export function yourTurnOf({ archived, asks, raises, participants, pendingChanges, changesMark, editor, turn, run }: Waiting, now = Date.now()): YourTurn {
  // Lo que quedó pendiente vuelve al restaurarla.
  if (archived) return { run: null, asks: [], raises: [], files: 0, ready: false, preparing: 0 };
  const files = turn !== null && turn.agentId === editor ? 0 : pendingChanges;
  const preparing = isPreparing(changesMark, now) ? files : 0;
  const named = ({ seq, agentId, text, at }: Room['asks'][number]): OpenAsk => ({
    seq,
    agentId,
    name: participants.find(({ id }) => id === agentId)?.name ?? texts().yourTurn.someAgent,
    text,
    at,
  });
  return {
    run: run?.state === 'pending' ? run : null,
    asks: asks.map(named),
    raises: raises.map(named),
    files: files - preparing,
    ready: changesMark?.state === 'ready',
    preparing,
  };
}

// El mensaje llega antes que la sala actualizada: hasta que la sala lo cuenta, su pedido está abierto.
export const isAskOpen = ({ asks, lastMessageSeq }: Pick<Room, 'asks' | 'lastMessageSeq'>, seq: number): boolean =>
  seq > lastMessageSeq || asks.some((ask) => ask.seq === seq);

export const FILES_KEY = 'files';

export const pendingKeys = ({ run, asks, raises, files }: YourTurn): string[] => [
  ...(run ? [run.id] : []),
  ...asks.map(({ seq }) => String(seq)),
  ...raises.map(({ seq }) => String(seq)),
  ...(files > 0 ? [FILES_KEY] : []),
];

export const without = ({ run, asks, raises, files, ready, preparing }: YourTurn, keys: ReadonlySet<string>): YourTurn => {
  const isLeft = ({ seq }: OpenAsk) => !keys.has(String(seq));
  return { run: run && !keys.has(run.id) ? run : null, asks: asks.filter(isLeft), raises: raises.filter(isLeft), files: keys.has(FILES_KEY) ? 0 : files, ready, preparing };
};

// En la lista de salas va primero lo que frena a un agente.
export function rowSummary(room: Waiting): string | null {
  const { run, asks, raises, files } = yourTurnOf(room);
  const t = texts().yourTurn.counts;
  const waiting = [[run ? 1 : 0, t.permits], [asks.length, t.asks], [raises.length, t.raises], [files, t.files]] as const;
  return waiting.filter(([count]) => count > 0).map(([count, phrase]) => phrase({ count })).join(' · ') || null;
}

export function describeFiles({ files, ready }: Pick<YourTurn, 'files' | 'ready'>): string {
  const t = texts().yourTurn;
  return (ready ? t.filesReady : t.files)({ count: files });
}

export function describeMark({ changesMark, pendingChanges: count }: Pick<Room, 'changesMark' | 'pendingChanges'>, now: number): string | null {
  if (!changesMark || count === 0) return null;
  const { state, by: name, at } = changesMark;
  const t = texts().changesMark;
  const ago = describeAgo(now - Date.parse(at));
  if (state === 'ready') return t.ready({ name, count, ago });
  if (state === 'changed') return t.changed({ count });
  return isPreparing(changesMark, now) ? t.preparing({ name, count }) : t.stalled({ name, count, ago });
}

const describeRun = ({ requesterName }: Run): string => texts().yourTurn.run({ name: requesterName });

function describeAsks(asks: OpenAsk[]): string {
  const t = texts().yourTurn;
  return asks.length === 1 ? t.ask(asks[0]!) : t.asks({ count: asks.length, names: asks.map(({ name }) => name) });
}

function describeRaises(raises: OpenAsk[]): string {
  const t = texts().yourTurn;
  return raises.length === 1 ? t.raise(raises[0]!) : t.raises({ count: raises.length });
}

export function summarize({ run, asks, raises, files, ready }: YourTurn): string {
  return [run && describeRun(run), asks.length > 0 && describeAsks(asks), raises.length > 0 && describeRaises(raises), files > 0 && describeFiles({ files, ready })].filter(Boolean).join(' · ');
}

// Sin la cantidad de archivos: un lector de pantalla repetiría el aviso con cada archivo que edita el agente.
export function announce({ run, asks, raises, files, ready }: YourTurn): string {
  const t = texts().yourTurn;
  const summary = [run && describeRun(run), asks.length > 0 && describeAsks(asks), raises.length > 0 && describeRaises(raises), files > 0 && (ready ? t.filesReadyWaiting : t.filesWaiting)].filter(Boolean).join('. ');
  return summary && t.announce({ summary });
}
