import { useState, type MouseEvent } from 'react';
import { calledByApplying } from '../shared/recipients.ts';
import { MAX_COMMIT_CHARS, type ChangeKind, type PendingChange, type PendingChanges, type Room } from '../shared/types.ts';
import { applyChanges, commitChanges, discardChanges } from './api.ts';
import { isSecondClick } from './clicks.ts';
import { Dialog } from './Dialog.tsx';
import { Diff } from './Diff.tsx';
import { LastRun } from './LastRun.tsx';
import { useAction } from './useAction.ts';
import { useChanges } from './useChanges.ts';

const KINDS: Record<ChangeKind, string> = { created: 'Nuevo', modified: 'Modificado', deleted: 'Borrado' };

const countFiles = (total: number) => (total === 1 ? '1 archivo' : `${total} archivos`);

// El token no cambia cuando el conflicto aparece o se resuelve en la carpeta de la persona, ni cuando se mueve la rama.
const conflictsOf = ({ head, files }: PendingChanges) =>
  JSON.stringify([head, files.map(({ path, conflict, committed }) => [path, conflict, committed])]);

const joinNames = new Intl.ListFormat('es-AR', { type: 'conjunction' });

export function ChangesTab({ room }: { room: Room }) {
  const { view, setView, failed } = useChanges(room);
  // Lo que la persona está mirando: si los cambios se actualizan, no se reemplaza hasta que lo pida.
  const [reviewed, setReviewed] = useState<PendingChanges | null>(null);
  const editor = room.participants.find(({ id }) => id === room.editor)?.name;

  if (!view) return <p className="muted" role="status">{failed ? 'No se pudieron leer los cambios.' : 'Cargando…'}</p>;

  const { files } = view;
  return (
    <>
      <div>
        <h2>Cambios</h2>
        <p className="muted">
          {files.length === 0
            ? `No hay cambios pendientes.${editor ? ` Pedile a ${editor} que modifique algo del repo.` : ''}`
            : `${countFiles(files.length)} sin aplicar. Tu carpeta sigue igual.`}
        </p>
        {files.length > 0 && room.proposal && (
          <p className="muted">{room.proposal.by} propuso un mensaje para commitearlos.</p>
        )}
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
          <button className="primary" onClick={() => setReviewed(view)}>Revisar y aplicar</button>
        </>
      )}
      <LastRun room={room} token={view.token} />
      {reviewed && (
        <Review
          room={room}
          view={reviewed}
          outdated={view.token !== reviewed.token || conflictsOf(view) !== conflictsOf(reviewed)}
          onView={(updated) => {
            setView(updated);
            setReviewed(updated);
          }}
          onRefresh={() => setReviewed(view)}
          onClose={() => setReviewed(null)}
        />
      )}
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
  outdated: boolean;
  onView: (view: PendingChanges) => void;
  onRefresh: () => void;
  onClose: () => void;
}

function Review({ room, view, outdated, onView, onRefresh, onClose }: ReviewProps) {
  const { busy, problem, run } = useAction();
  const [confirming, setConfirming] = useState<string | null>(null);
  // Mientras la persona no escriba, el campo sigue a la propuesta del agente.
  const [draft, setDraft] = useState<string | null>(null);
  const message = draft ?? room.proposal?.message ?? '';
  const { token, head, files } = view;
  const conflicts = files.filter(({ conflict }) => conflict).length;
  const blocked = busy || outdated || room.turn !== null;
  const { called } = calledByApplying(room);

  const finish = (updated: PendingChanges) => {
    onView(updated);
    setConfirming(null);
    if (updated.files.length === 0) onClose();
  };

  // Lleva el token: si los cambios se actualizan, hay que volver a confirmar.
  const confirmationOf = (path = '') => `${token}:${path}`;
  const discard = (event: MouseEvent, path?: string) => {
    if (confirming !== confirmationOf(path)) setConfirming(confirmationOf(path));
    else if (!isSecondClick(event)) void run(async () => finish(await discardChanges(room.id, token, path)));
  };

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
                  onClick={(event) => discard(event, file.path)}
                >
                  {confirming === confirmationOf(file.path) ? 'Sí, descartar' : 'Descartar'}
                </button>
              </div>
              {file.before === '' && file.after === '' ? (
                <p className="muted">Archivo vacío.</p>
              ) : (
                <Diff before={file.before} after={file.after} />
              )}
              {file.committed !== null && (
                <details>
                  <summary className="sensitive">
                    Ya tenía cambios tuyos sin commitear: un commit se los lleva también. Ver todo lo que entraría
                  </summary>
                  <Diff before={file.committed} after={file.after} />
                </details>
              )}
            </li>
          ))}
        </ul>
        <p className="muted">
          Aplicar escribe en tu carpeta, sin commitear. Si tenés un proceso que la vigila, como un servidor de
          desarrollo, va a ejecutar el código nuevo enseguida.
        </p>
        <label htmlFor="commit-message">
          {room.proposal && draft === null ? `Mensaje de commit que propuso ${room.proposal.by}` : 'Mensaje de commit'}
        </label>
        <textarea
          id="commit-message"
          className="mono"
          rows={3}
          maxLength={MAX_COMMIT_CHARS}
          value={message}
          onChange={(event) => setDraft(event.target.value)}
        />
        <p className="muted">
          Aplicar y commitear commitea solo estos archivos en tu rama actual, con tu usuario de Git y sin push. Corren
          los hooks del repo, que pueden ejecutar código de estos mismos cambios, y la app no responde hasta que
          terminan. Si el commit falla, los cambios quedan aplicados y el motivo aparece en el chat.
        </p>
        {room.blind && <p role="status">Con una ronda a ciegas abierta no se commitea.</p>}
        {head === null && <p role="status">No pude leer el repo con Git, así que desde acá no se puede commitear.</p>}
        {outdated && (
          <p className="error" role="alert">
            Los cambios se modificaron mientras los revisabas.{' '}
            <button type="button" className="small" onClick={onRefresh}>Ver los nuevos</button>
          </p>
        )}
        {room.turn && <p role="status">Hay un turno en curso: esperá a que termine, o cortalo.</p>}
        {conflicts > 0 && (
          <p className="error">
            Para aplicar el resto, descartá {conflicts === 1 ? 'el archivo' : 'los archivos'} con conflicto y pedile al
            agente que {conflicts === 1 ? 'lo' : 'los'} rehaga sobre tu versión.
          </p>
        )}
        {problem && <p className="error" role="alert">{problem}</p>}
        {called && !room.paused && <p className="muted">Al aplicar, le avisa a {called.name}.</p>}
        <div className="row">
          <button
            className="primary approve"
            disabled={blocked || conflicts > 0}
            onClick={() => run(async () => finish(await applyChanges(room.id, token)))}
          >
            Aplicar a mi carpeta
          </button>
          <button
            className="primary"
            disabled={blocked || conflicts > 0 || room.blind !== null || head === null || message.trim() === ''}
            onClick={() => head !== null && run(async () => finish(await commitChanges(room.id, token, message, head)))}
          >
            Aplicar y commitear
          </button>
          <button className="secondary danger" disabled={blocked} onClick={discard}>
            {confirming === confirmationOf() ? 'Sí, descartar todo' : 'Descartar todo'}
          </button>
          <button className="secondary" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </Dialog>
  );
}
