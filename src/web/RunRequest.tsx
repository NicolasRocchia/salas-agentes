import type { PendingChange, Room, Run } from '../shared/types.ts';
import { answerRun, approveRun } from './api.ts';
import { Command } from './Command.tsx';
import { useAction } from './useAction.ts';
import { useChanges } from './useChanges.ts';

const MAX_LISTED = 8;

interface RunRequestProps {
  room: Room;
  run: Run;
  onReview: () => void;
}

export function RunRequest({ room, run, onReview }: RunRequestProps) {
  const { busy, problem, run: act } = useAction();
  const { view, failed } = useChanges(room);
  const files = view?.files ?? [];
  const listed = files.length > MAX_LISTED ? files.filter(({ sensitive }) => sensitive) : files;
  const stale = run.repoVersion !== room.repoVersion;

  const answer = (send: () => Promise<unknown>) => {
    if (!busy) void act(send);
  };

  return (
    <section aria-labelledby="run-title" tabIndex={-1}>
      <h2 id="run-title">{run.requesterName} pide permiso para correr este comando</h2>
      <div className="run-requested"><Command text={run.command} /></div>
      <p>Motivo: {run.reason}</p>
      {stale ? (
        <p className="error">Los cambios se modificaron después del pedido. Rechazalo y pedile que lo haga de nuevo.</p>
      ) : (
        <>
          <p className="muted">
            Corre en una copia de tu carpeta como está ahora{view && files.length === 0 ? '. No hay cambios pendientes.' : ', más estos cambios:'}
          </p>
          {listed.length > 0 && <RunFiles files={listed} />}
          {listed.length < files.length && (
            <details>
              <summary>Ver los {files.length} archivos</summary>
              <RunFiles files={files} />
            </details>
          )}
          {failed && <p className="error" role="alert">No se pudieron leer los cambios.</p>}
          <p className="muted">Usa tu usuario de Windows: puede acceder a tus archivos y a internet.</p>
        </>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="pending-actions">
        <button
          className="primary approve"
          disabled={stale || !view}
          aria-disabled={busy}
          data-commits
          onClick={() => answer(() => approveRun(room.id, run.id, view!.token))}
        >
          Correr
        </button>
        <button className="secondary" aria-disabled={busy} data-commits onClick={() => answer(() => answerRun(room.id, run.id, 'reject'))}>
          Rechazar
        </button>
        {files.length > 0 && <button className="plain" onClick={onReview}>Ver cambios</button>}
      </div>
    </section>
  );
}

function RunFiles({ files }: { files: PendingChange[] }) {
  return (
    <ul className="run-files">
      {files.map(({ path, sensitive }) => (
        <li key={path}>
          <span className="mono">{path}</span>
          {sensitive && <span className="sensitive"> · puede cambiar lo que se ejecuta: revisalo bien</span>}
        </li>
      ))}
    </ul>
  );
}
