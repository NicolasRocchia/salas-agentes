import type { Room } from '../shared/types.ts';
import { answerRun, cutTurn } from './api.ts';
import { isSecondClick } from './clicks.ts';
import { Command } from './Command.tsx';
import { Elapsed } from './Elapsed.tsx';
import { describeStatus } from './statusText.ts';
import { useAction } from './useAction.ts';

export function StatusLine({ room }: { room: Room }) {
  const { turn, run, participants } = room;
  const agent = participants.find(({ id }) => id === turn?.agentId);
  const text = describeStatus(room);
  return (
    <>
      {run?.state === 'running' && (
        <div className="now">
          <div className="now-text">
            <p>Corriendo <Command text={run.command} />, <Elapsed since={run.startedAt!} />.</p>
            <Cut key={run.id} label="Cortar" onCut={() => answerRun(room.id, run.id, 'cut')} />
          </div>
        </div>
      )}
      {turn && (
        <div className="now">
          <strong style={{ color: agent?.color ?? undefined }}>{agent?.name}</strong>
          <div className="now-text">
            <p>está pensando, <Elapsed since={turn.startedAt} />. {text}</p>
            <Cut key={turn.id} label="Cortar turno" onCut={() => cutTurn(room.id, turn.id)} />
          </div>
        </div>
      )}
      {!turn && text && (
        <div className="now held">
          <p className="now-text">{text}</p>
        </div>
      )}
    </>
  );
}

function Cut({ label, onCut }: { label: string; onCut: () => Promise<unknown> }) {
  const { busy, problem, run } = useAction();
  return (
    <>
      <button className="plain" disabled={busy} onClick={(event) => !isSecondClick(event) && run(onCut)}>{label}</button>
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  );
}
