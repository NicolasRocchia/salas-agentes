import type { Room, Run } from '../shared/types.ts';
import { answerRun, approveRun } from './api.ts';
import { Command } from './Command.tsx';
import { Elapsed } from './Elapsed.tsx';
import { useAction } from './useAction.ts';
import { useChanges } from './useChanges.ts';

interface RunCardProps {
  room: Room;
  onShowChanges: () => void;
}

export function RunCard({ room, onShowChanges }: RunCardProps) {
  const { run } = room;
  if (run?.state === 'running') return <RunningCard room={room} run={run} />;
  if (run?.state === 'pending') return <RequestCard key={run.id} room={room} run={run} onShowChanges={onShowChanges} />;
  return null;
}

function RunningCard({ room, run }: { room: Room; run: Run }) {
  const { busy, problem, run: act } = useAction();
  return (
    <section className="run-card" aria-label="Corrida en curso">
      <div className="change-header">
        <span role="status">
          Corriendo <Command text={run.command} /> · <Elapsed since={run.startedAt!} />
        </span>
        <button className="small" disabled={busy} onClick={() => act(() => answerRun(room.id, run.id, 'cut'))}>
          Cortar
        </button>
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}

function RequestCard({ room, run, onShowChanges }: RunCardProps & { run: Run }) {
  const { busy, problem, run: act } = useAction();
  const { view, failed } = useChanges(room);
  const stale = run.repoVersion !== room.repoVersion;

  return (
    <section className="run-card" aria-labelledby="run-title">
      <h2 id="run-title">{run.requesterName} pide correr este comando</h2>
      <div className="run-requested"><Command text={run.command} /></div>
      <p>Motivo: {run.reason}</p>
      {view && view.files.length > 0 && (
        <ul className="run-files">
          {view.files.map(({ path, sensitive }) => (
            <li key={path}>
              <span className="mono">{path}</span>
              {sensitive && <span className="sensitive"> · puede cambiar lo que se ejecuta: revisalo bien</span>}
            </li>
          ))}
        </ul>
      )}
      {view?.files.length === 0 && <p className="muted">Sin cambios pendientes.</p>}
      {failed && <p className="error" role="alert">No se pudieron leer los cambios.</p>}
      {stale ? (
        <p className="error">Los cambios se modificaron después del pedido. Rechazalo y pedile que lo haga de nuevo.</p>
      ) : (
        <p className="muted">
          Corre en una copia de tu carpeta como está ahora, más estos cambios. Usa tu usuario de Windows: el
          comando puede acceder a tus archivos y a internet.
        </p>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="row">
        <button
          className="primary"
          disabled={busy || stale || !view}
          onClick={() => act(() => approveRun(room.id, run.id, view!.token))}
        >
          Correr
        </button>
        <button className="secondary" disabled={busy} onClick={() => act(() => answerRun(room.id, run.id, 'reject'))}>
          Rechazar
        </button>
        <button className="secondary" onClick={onShowChanges}>Ver cambios</button>
      </div>
    </section>
  );
}
