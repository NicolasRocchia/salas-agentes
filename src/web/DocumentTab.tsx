import { useState } from 'react';
import type { DocumentFile, DocumentView, Room } from '../shared/types.ts';
import { discardFile, importFile, restoreVersion } from './api.ts';
import { CopyButton } from './CopyButton.tsx';
import { Diff } from './Diff.tsx';
import { DocumentEditor } from './DocumentEditor.tsx';
import { DocumentHistory } from './DocumentHistory.tsx';
import { readDraft } from './draft.ts';
import { useAction } from './useAction.ts';
import { useDocument } from './useDocument.ts';

export function DocumentTab({ room }: { room: Room }) {
  const { view, failed, load } = useDocument(room.id, room.documentVersion);
  const [open, setOpen] = useState<'editor' | 'history' | null>(null);
  const { busy, problem, run } = useAction();

  if (!view) return <p className="muted" role="status">{failed ? 'No se pudo leer el documento.' : 'Cargando…'}</p>;

  const { version, last, sections, file } = view;
  const close = () => setOpen(null);

  return (
    <>
      <div>
        <h2>documento.md</h2>
        <p className="muted">
          {last ? `Versión ${version} · último cambio de ${last.authorName}` : 'Todavía está vacío. Escribilo vos o pedíselo a un agente.'}
        </p>
      </div>
      {file.state === 'changed' && <ChangedFile roomId={room.id} view={view} file={file} load={load} />}
      {file.state === 'outdated' && (
        <p className="muted" role="status">
          El archivo está atrasado o falta. Se actualiza solo; si lo tenés abierto en otro programa, cerralo.
        </p>
      )}
      <ul className="section-list">
        {sections.map((section) => (
          <li key={section.title ?? ''}>
            <span className="section-title">{section.title ?? 'Antes del primer título'}</span>
            <span className="muted" style={{ color: section.authorColor ?? undefined }}>
              {section.authorName}{section.version === version && ' · recién'}
            </span>
          </li>
        ))}
      </ul>
      {last && (
        <section className="last-change" aria-labelledby="last-change-title">
          <h2 id="last-change-title">Último cambio</h2>
          <p className="muted">{last.reason}</p>
          <Diff before={view.previousContent} after={view.content} />
        </section>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
      <button className="primary" onClick={() => setOpen('editor')}>
        {readDraft(room.id) ? 'Seguir con mi borrador' : 'Ver y editar'}
      </button>
      {last && (
        <>
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              run(() => load(() => restoreVersion(room.id, { version: version - 1, baseVersion: version })))
            }
          >
            {version === 1 ? 'Deshacer y dejarlo vacío' : `Volver a la versión ${version - 1}`}
          </button>
          <button className="secondary" onClick={() => setOpen('history')}>Historial</button>
        </>
      )}
      <CopyButton text={view.path} label="Copiar ruta del archivo" />
      {open === 'editor' && <DocumentEditor roomId={room.id} view={view} load={load} onClose={close} />}
      {open === 'history' && <DocumentHistory roomId={room.id} view={view} load={load} onClose={close} />}
    </>
  );
}

interface ChangedFileProps {
  roomId: string;
  view: DocumentView;
  file: Extract<DocumentFile, { state: 'changed' }>;
  load: (request: () => Promise<DocumentView>) => Promise<void>;
}

function ChangedFile({ roomId, view, file, load }: ChangedFileProps) {
  const { busy, problem, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const { fingerprint, content } = file;
  return (
    <section className="warning" aria-labelledby="changed-file-title">
      <h2 id="changed-file-title">El archivo cambió por fuera</h2>
      {content === null ? (
        <p>No se puede traer: {file.problem}</p>
      ) : (
        <>
          <p>Así quedaría el documento si traés los cambios:</p>
          <Diff before={view.content} after={content} />
          <button
            className="small"
            disabled={busy}
            onClick={() => run(() => load(() => importFile(roomId, { fingerprint, baseVersion: view.version })))}
          >
            Traer los cambios
          </button>
        </>
      )}
      <button
        className="small"
        disabled={busy}
        onClick={() =>
          confirming ? run(() => load(() => discardFile(roomId, fingerprint))) : setConfirming(true)
        }
      >
        {confirming ? 'Sí, perder lo que cambié en el archivo' : 'Descartarlos'}
      </button>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
