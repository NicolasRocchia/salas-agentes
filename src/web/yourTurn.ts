import { texts } from '../shared/texts/index.ts';
import type { Room, Run } from '../shared/types.ts';

export interface OpenAsk {
  seq: number;
  name: string;
  text: string;
  at: string;
}

export interface YourTurn {
  run: Run | null;
  asks: OpenAsk[];
  raises: OpenAsk[];
  files: number;
}

export function yourTurnOf({ archived, asks, raises, participants, pendingChanges, editor, turn, run }: Pick<Room, 'archived' | 'asks' | 'raises' | 'participants' | 'pendingChanges' | 'editor' | 'turn' | 'run'>): YourTurn {
  // Lo que quedó pendiente vuelve al restaurarla.
  if (archived) return { run: null, asks: [], raises: [], files: 0 };
  const editing = turn !== null && turn.agentId === editor;
  const named = ({ seq, agentId, text, at }: Room['asks'][number]): OpenAsk => ({
    seq,
    name: participants.find(({ id }) => id === agentId)?.name ?? texts().yourTurn.someAgent,
    text,
    at,
  });
  return {
    run: run?.state === 'pending' ? run : null,
    asks: asks.map(named),
    raises: raises.map(named),
    files: editing ? 0 : pendingChanges,
  };
}

// El mensaje llega antes que la sala actualizada: hasta que la sala lo cuenta, su pedido está abierto.
export const isAskOpen = ({ asks, lastMessageSeq }: Pick<Room, 'asks' | 'lastMessageSeq'>, seq: number): boolean =>
  seq > lastMessageSeq || asks.some((ask) => ask.seq === seq);

export const pendingKeys = ({ run, asks, raises, files }: YourTurn): string[] => [
  ...(run ? [run.id] : []),
  ...asks.map(({ seq }) => String(seq)),
  ...raises.map(({ seq }) => `mesa-${seq}`),
  ...(files > 0 ? ['files'] : []),
];

// En la lista de salas va primero lo que frena a un agente.
export function rowSummary(room: Parameters<typeof yourTurnOf>[0]): string | null {
  const { run, asks, raises, files } = yourTurnOf(room);
  const t = texts().yourTurn.counts;
  const waiting = [[run ? 1 : 0, t.permits], [asks.length, t.asks], [raises.length, t.raises], [files, t.files]] as const;
  return waiting.filter(([count]) => count > 0).map(([count, phrase]) => phrase({ count })).join(' · ') || null;
}

export const describeFiles = (files: number): string => texts().yourTurn.files({ count: files });

const describeRun = ({ requesterName }: Run): string => texts().yourTurn.run({ name: requesterName });

function describeAsks(asks: OpenAsk[]): string {
  const t = texts().yourTurn;
  return asks.length === 1 ? t.ask(asks[0]!) : t.asks({ count: asks.length, names: asks.map(({ name }) => name) });
}

function describeRaises(raises: OpenAsk[]): string {
  const t = texts().yourTurn;
  return raises.length === 1 ? t.raise(raises[0]!) : t.raises({ count: raises.length });
}

export function summarize({ run, asks, raises, files }: YourTurn): string {
  return [run && describeRun(run), asks.length > 0 && describeAsks(asks), raises.length > 0 && describeRaises(raises), files > 0 && describeFiles(files)].filter(Boolean).join(' · ');
}

// Sin la cantidad de archivos: un lector de pantalla repetiría el aviso con cada archivo que edita el agente.
export function announce({ run, asks, raises, files }: YourTurn): string {
  const t = texts().yourTurn;
  const summary = [run && describeRun(run), asks.length > 0 && describeAsks(asks), raises.length > 0 && describeRaises(raises), files > 0 && t.filesWaiting].filter(Boolean).join('. ');
  return summary && t.announce({ summary });
}
