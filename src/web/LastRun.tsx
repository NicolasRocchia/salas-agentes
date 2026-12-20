import { useState } from 'react';
import type { Room, Run, RunState } from '../shared/types.ts';
import { fetchRunOutput, startRun } from './api.ts';
import { Command } from './Command.tsx';
import { useAction } from './useAction.ts';

const RESULTS: Partial<Record<RunState, string>> = {
  passed: 'terminó sin error',
  failed: 'terminó con error',
  timeout: 'no terminó a tiempo',
  broken: 'no se pudo preparar',
  cut: 'se cortó',
  lost: 'se interrumpió al cerrarse la app',
};

export function LastRun({ room, token }: { room: Room; token: string }) {
  const { busy, problem, run: act } = useAction();
  const { run, commands } = room;
  const waiting = run?.state === 'pending' || run?.state === 'running';
  const result = run && RESULTS[run.state];
  if (commands.length === 0 && !result) return null;

  return (
    <section className="rules" aria-labelledby="last-run-title">
      <h2 id="last-run-title">Corridas</h2>
      {result && <Result key={run.id} room={room} run={run} result={result} />}
      {commands.map((command) => (
        <button
          key={command}
          className="secondary run-command"
          disabled={busy || waiting}
          onClick={() => act(() => startRun(room.id, command, token))}
        >
          Probar <Command text={command} />
        </button>
      ))}
      {commands.length > 0 && (
        <p className="muted">Los últimos comandos que aceptaste. Corren en una copia con los cambios, con tu usuario de Windows.</p>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}

function Result({ room, run, result }: { room: Room; run: Run; result: string }) {
  const [output, setOutput] = useState<string | null>(null);
  const { problem, run: act } = useAction();
  const current = run.repoVersion === room.repoVersion;
  return (
    <>
      <p className={run.state !== 'passed' ? 'danger' : current ? undefined : 'sensitive'}>
        <Command text={run.command} /> {result}
        {current ? '.' : ', con una versión anterior de los cambios.'}
      </p>
      <details
        onToggle={(event) => {
          if (event.currentTarget.open && output === null) {
            void act(async () => setOutput((await fetchRunOutput(room.id, run.id)).output));
          }
        }}
      >
        <summary>Ver la salida</summary>
        {output !== null && <pre className="run-output">{output || 'No imprimió nada.'}</pre>}
      </details>
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  );
}
