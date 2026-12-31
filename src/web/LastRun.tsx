import { useState } from 'react';
import type { Room, Run, RunState } from '../shared/types.ts';
import { fetchRunOutput, startRun } from './api.ts';
import { Command } from './Command.tsx';
import { Rich } from './Rich.tsx';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

const ENDED = ['passed', 'failed', 'timeout', 'broken', 'cut', 'lost'] as const satisfies readonly RunState[];

type Ended = Run & { state: (typeof ENDED)[number] };

const hasEnded = (run: Run): run is Ended => (ENDED as readonly RunState[]).includes(run.state);

export function LastRun({ room, token }: { room: Room; token: string }) {
  const { lastRun: t } = useTexts();
  const { busy, problem, run: act } = useAction();
  const { run } = room;
  const commands = room.archived ? [] : room.commands;
  const waiting = run?.state === 'pending' || run?.state === 'running';
  const ended = run && hasEnded(run) ? run : null;
  if (commands.length === 0 && !ended) return null;

  return (
    <section className="rules" aria-labelledby="last-run-title">
      <h2 id="last-run-title">{t.title}</h2>
      {ended && <Result key={ended.id} room={room} run={ended} />}
      {commands.map((command) => (
        <button
          key={command}
          className="secondary run-command"
          disabled={busy || waiting}
          onClick={() => act(() => startRun(room.id, command, token))}
        >
          <Rich parts={t.try.parts({ command: <Command text={command} /> })} />
        </button>
      ))}
      {commands.length > 0 && <p className="muted">{t.accepted}</p>}
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}

function Result({ room, run }: { room: Room; run: Ended }) {
  const { lastRun: t } = useTexts();
  const [output, setOutput] = useState<string | null>(null);
  const { problem, run: act } = useAction();
  const current = run.repoVersion === room.repoVersion;
  return (
    <>
      <p className={run.state !== 'passed' ? 'danger' : current ? undefined : 'sensitive'}>
        <Rich parts={(current ? t.result : t.resultBefore)[run.state].parts({ command: <Command text={run.command} /> })} />
      </p>
      <details
        onToggle={(event) => {
          if (event.currentTarget.open && output === null) {
            void act(async () => setOutput((await fetchRunOutput(room.id, run.id)).output));
          }
        }}
      >
        <summary>{t.seeOutput}</summary>
        {output !== null && <pre className="run-output">{output || t.noOutput}</pre>}
      </details>
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  );
}
