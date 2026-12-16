import { useCallback, useEffect, useState } from 'react';
import type { ChangeKind, PendingChange, PendingChanges, Room } from '../shared/types.ts';
import { applyChanges, discardChanges, fetchChanges } from './api.ts';
import { Dialog } from './Dialog.tsx';
import { Diff } from './Diff.tsx';
import { useAction } from './useAction.ts';

const KINDS: Record<ChangeKind, string> = { created: 'Nuevo', modified: 'Modificado', deleted: 'Borrado' };

const countFiles = (total: number) => (total === 1 ? '1 archivo' : `${total} archivos`);

const joinNames = new Intl.ListFormat('es-AR', { type: 'conjunction' });

export function ChangesTab({ room }: { room: Room }) {
  const [view, setView] = useState<PendingChanges | null>(null);
  const [failed, setFailed] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setView(await fetchChanges(room.id));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [room.id]);

  useEffect(() => {
    void refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh, room.repoVersion]);

  if (!view) return <p className="muted" role="status">{failed ? 'No se pudieron leer los cambios.' : 'Cargando…'}</p>;

  const { files } = view;
  return (
    <>
      <div>
        <h2>Cambios</h2>
        <p className="muted">
          {files.length === 0
            ? 'No hay cambios pendientes. Pedile a un agente que modifique algo del repo.'
            : `${countFiles(files.length)} sin aplicar. Tu carpeta sigue igual.`}
        </p>
      </div>
      {files.length > 0 && (
        <>
          <ul className="section-list">
            {files.map((file) => (
              <li key={file.path} className="change">
                <span className="mono">{file.path}</span>
                <ChangeSummary file={file} />
              </li>
            ))}
          </ul>
          <button className="primary" onClick={() => setReviewing(true)}>Revisar y aplicar</button>
        </>
      )}
      {reviewing && <Review room={room} view={view} onView={setView} onClose={() => setReviewing(false)} />}
    </>
  );
}

function ChangeSummary({ file }: { file: PendingChange }) {
  return (
    <>
      <span className="muted">{KINDS[file.kind]} · {joinNames.format(file.authors)}</span>
      {file.conflict && <span className="error">Conflicto: {file.conflict}</span>}
      {file.sensitive && <span className="sensitive">Otras herramientas lo ejecutan u obedecen: revisalo bien</span>}
    </>
  );
}

interface ReviewProps {
  room: Room;
  view: PendingChanges;
  onView: (view: PendingChanges) => void;
  onClose: () => void;
}

function Review({ room, view, onView, onClose }: ReviewProps) {
  const { busy, problem, run } = useAction();
  const [confirming, setConfirming] = useState<string | null>(null);
  const { token, files } = view;
  const conflicts = files.filter(({ conflict }) => conflict).length;
  const blocked = busy || room.turn !== null;

  const finish = (updated: PendingChanges) => {
    onView(updated);
    setConfirming(null);
    if (updated.files.length === 0) onClose();
  };

  // Lleva el token: si los cambios se actualizan, hay que volver a confirmar.
  const confirmationOf = (path = '') => `${token}:${path}`;
  const discard = (path?: string) =>
    confirming === confirmationOf(path)
      ? run(async () => finish(await discardChanges(room.id, token, path)))
      : setConfirming(confirmationOf(path));

  return (
    <Dialog titleId="changes-title" wide onClose={onClose}>
      <div className="dialog-form">
        <h2 id="changes-title">Cambios en {countFiles(files.length)}</h2>
        <p className="repo-path mono">{room.repo}</p>
        <ul className="change-list">
          {files.map((file) => (
            <li key={file.path}>
              <div className="change-header">
                <div className="change">
                  <span className="mono">{file.path}</span>
                  <ChangeSummary file={file} />
                  <span className="muted">{file.reason}</span>
                </div>
                <button
                  className="small"
                  disabled={blocked}
                  aria-label={`${confirming === confirmationOf(file.path) ? 'Sí, descartar' : 'Descartar'} los cambios de ${file.path}`}
                  onClick={() => discard(file.path)}
                >
                  {confirming === confirmationOf(file.path) ? 'Sí, descartar' : 'Descartar'}
                </button>
              </div>
              {file.before === '' && file.after === '' ? (
                <p className="muted">Archivo vacío.</p>
              ) : (
                <Diff before={file.before} after={file.after} />
              )}
            </li>
          ))}
        </ul>
        <p className="muted">
          Aplicar escribe en tu carpeta, sin commitear. Si tenés un proceso que la vigila, como un servidor de
          desarrollo, va a ejecutar el código nuevo enseguida.
        </p>
        {room.turn && <p role="status">Hay un turno en curso: esperá a que termine, o cortalo.</p>}
        {conflicts > 0 && (
          <p className="error">
            Para aplicar el resto, descartá {conflicts === 1 ? 'el archivo' : 'los archivos'} con conflicto y pedile al
            agente que {conflicts === 1 ? 'lo' : 'los'} rehaga sobre tu versión.
          </p>
        )}
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="row">
          <button
            className="primary"
            disabled={blocked || conflicts > 0}
            onClick={() => run(async () => finish(await applyChanges(room.id, token)))}
          >
            Aplicar a mi carpeta
          </button>
          <button className="secondary danger" disabled={blocked} onClick={() => discard()}>
            {confirming === confirmationOf() ? 'Sí, descartar todo' : 'Descartar todo'}
          </button>
          <button className="secondary" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </Dialog>
  );
}
