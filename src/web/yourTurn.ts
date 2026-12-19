import type { Room, Run } from '../shared/types.ts';

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

export interface OpenAsk {
  seq: number;
  name: string;
  text: string;
  at: string;
}

export interface YourTurn {
  run: Run | null;
  asks: OpenAsk[];
  files: number;
}

export function yourTurnOf({ asks, participants, pendingChanges, editor, turn, run }: Pick<Room, 'asks' | 'participants' | 'pendingChanges' | 'editor' | 'turn' | 'run'>): YourTurn {
  const editing = turn !== null && turn.agentId === editor;
  return {
    run: run?.state === 'pending' ? run : null,
    asks: asks.map(({ seq, agentId, text, at }) => ({
      seq,
      name: participants.find(({ id }) => id === agentId)?.name ?? 'Un agente',
      text,
      at,
    })),
    files: editing ? 0 : pendingChanges,
  };
}

// El mensaje llega antes que la sala actualizada: hasta que la sala lo cuenta, su pedido está abierto.
export const isAskOpen = ({ asks, lastMessageSeq }: Pick<Room, 'asks' | 'lastMessageSeq'>, seq: number): boolean =>
  seq > lastMessageSeq || asks.some((ask) => ask.seq === seq);

export const pendingKeys = ({ run, asks, files }: YourTurn): string[] => [
  ...(run ? [run.id] : []),
  ...asks.map(({ seq }) => String(seq)),
  ...(files > 0 ? ['files'] : []),
];

const count = (total: number, one: string, many: string): string | false => total > 0 && `${total}\u00a0${total === 1 ? one : many}`;

// En la lista de salas va primero lo que frena a un agente.
export function rowSummary(room: Parameters<typeof yourTurnOf>[0]): string | null {
  const { run, asks, files } = yourTurnOf(room);
  return [count(run ? 1 : 0, 'permiso', 'permisos'), count(asks.length, 'pedido', 'pedidos'), count(files, 'archivo', 'archivos')].filter(Boolean).join(' · ') || null;
}

export const describeFiles = (files: number): string => `${files === 1 ? '1 archivo' : `${files} archivos`} para aplicar`;

const describeRun = ({ requesterName }: Run): string => `${requesterName} pide permiso para correr un comando`;

function describeAsks(asks: OpenAsk[]): string {
  return asks.length === 1
    ? `${asks[0]!.name} te pide: ${asks[0]!.text}`
    : `${asks.length} pedidos: ${listFormat.format(asks.map(({ name }) => name))}`;
}

export function summarize({ run, asks, files }: YourTurn): string {
  return [run && describeRun(run), asks.length > 0 && describeAsks(asks), files > 0 && describeFiles(files)].filter(Boolean).join(' · ');
}

// Sin la cantidad de archivos: un lector de pantalla repetiría el aviso con cada archivo que edita el agente.
export function announce({ run, asks, files }: YourTurn): string {
  const text = [run && describeRun(run), asks.length > 0 && describeAsks(asks), files > 0 && 'hay archivos para aplicar'].filter(Boolean).join('. ');
  return text && `Te toca a vos: ${text}`;
}
