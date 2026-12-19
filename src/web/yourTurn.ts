import type { Room } from '../shared/types.ts';

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

export interface OpenAsk {
  seq: number;
  name: string;
  text: string;
  at: string;
}

export interface YourTurn {
  files: number;
  asks: OpenAsk[];
}

export function yourTurnOf({ asks, participants, pendingChanges, editor, turn }: Pick<Room, 'asks' | 'participants' | 'pendingChanges' | 'editor' | 'turn'>): YourTurn {
  const editing = turn !== null && turn.agentId === editor;
  return {
    files: editing ? 0 : pendingChanges,
    asks: asks.map(({ seq, agentId, text, at }) => ({
      seq,
      name: participants.find(({ id }) => id === agentId)?.name ?? 'Un agente',
      text,
      at,
    })),
  };
}

// El mensaje llega antes que la sala actualizada: hasta que la sala lo cuenta, su pedido está abierto.
export const isAskOpen = ({ asks, lastMessageSeq }: Pick<Room, 'asks' | 'lastMessageSeq'>, seq: number): boolean =>
  seq > lastMessageSeq || asks.some((ask) => ask.seq === seq);

const count = (total: number, one: string, many: string): string | false => total > 0 && `${total} ${total === 1 ? one : many}`;

// En la lista de salas va primero lo que frena a un agente.
export function rowSummary(room: Pick<Room, 'asks' | 'participants' | 'pendingChanges' | 'editor' | 'turn' | 'run'>): string | null {
  const { files, asks } = yourTurnOf(room);
  const runs = room.run?.state === 'pending' ? 1 : 0;
  return [count(runs, 'permiso', 'permisos'), count(asks.length, 'pedido', 'pedidos'), count(files, 'archivo', 'archivos')].filter(Boolean).join(' · ') || null;
}

export const describeFiles = (files: number): string => `${files === 1 ? '1 archivo' : `${files} archivos`} para aplicar`;

function describeAsks(asks: OpenAsk[]): string {
  return asks.length === 1
    ? `${asks[0]!.name} te pide: ${asks[0]!.text}`
    : `${asks.length} pedidos: ${listFormat.format(asks.map(({ name }) => name))}`;
}

export function summarize({ files, asks }: YourTurn): string {
  return [files > 0 && describeFiles(files), asks.length > 0 && describeAsks(asks)].filter(Boolean).join(' · ');
}

// Sin la cantidad de archivos: un lector de pantalla repetiría el aviso con cada archivo que edita el agente.
export function announce({ files, asks }: YourTurn): string {
  const text = [files > 0 && 'hay archivos para aplicar', asks.length > 0 && describeAsks(asks)].filter(Boolean).join('. ');
  return text && `Te toca a vos: ${text}`;
}
