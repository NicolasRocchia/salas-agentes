import type { ChangeKind, Room } from '../shared/types.ts';
import { LastRun } from './LastRun.tsx';
import { countFiles } from './review.ts';
import { useChanges } from './useChanges.ts';

const KINDS: Record<ChangeKind, string> = { created: 'Nuevo', modified: 'Modificado', deleted: 'Borrado' };

const joinNames = new Intl.ListFormat('es-AR', { type: 'conjunction' });

export function ChangesTab({ room, onReview }: { room: Room; onReview: () => void }) {
  const { view, failed } = useChanges(room);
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
                <span className="muted">{KINDS[file.kind]} · {joinNames.format(file.authors)}</span>
                {file.conflict && <span className="error">Conflicto: {file.conflict}</span>}
                {file.sensitive && <span className="sensitive">Otras herramientas lo ejecutan u obedecen: revisalo bien</span>}
              </li>
            ))}
          </ul>
          <button className="primary" onClick={onReview}>Revisar y aplicar</button>
        </>
      )}
      <LastRun room={room} token={view.token} />
    </>
  );
}
