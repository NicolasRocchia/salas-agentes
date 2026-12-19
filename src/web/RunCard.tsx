import type { Room, Run } from '../shared/types.ts';
import { answerRun } from './api.ts';
import { Command } from './Command.tsx';
import { Elapsed } from './Elapsed.tsx';
import { useAction } from './useAction.ts';

export function RunCard({ room, run }: { room: Room; run: Run }) {
  const { busy, problem, run: act } = useAction();
  return (
    <section className="run-card" aria-label="Corrida en curso">
      <span role="status">
        Corriendo <Command text={run.command} /> · <Elapsed since={run.startedAt!} />
      </span>
      <button className="small" disabled={busy} onClick={() => act(() => answerRun(room.id, run.id, 'cut'))}>
        Cortar
      </button>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
