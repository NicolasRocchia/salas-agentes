import { useState } from 'react';
import { displayFormats } from '../shared/formats.ts';
import type { DocumentBackup, DocumentFile, DocumentView, Room } from '../shared/types.ts';
import { deleteBackups, discardFile, importFile, restoreVersion } from './api.ts';
import { isSecondClick } from './clicks.ts';
import { CopyButton } from './CopyButton.tsx';
import { Diff } from './Diff.tsx';
import { DocumentHistory } from './DocumentHistory.tsx';
import { DocumentWindow, type DocumentPlace } from './DocumentWindow.tsx';
import { useHasDraft } from './draft.ts';
import { describeProblem } from './problems.ts';
import { useAction } from './useAction.ts';
import { useDocument, type LoadDocument } from './useDocument.ts';
import { useTexts } from './useTexts.ts';

export function DocumentTab({ room }: { room: Room }) {
  const { view, failed, load } = useDocument(room.id, room.documentVersion);
  const [place, setPlace] = useState<DocumentPlace | null>(null);
  const [history, setHistory] = useState(false);
  const { busy, problem, run } = useAction();
  const hasDraft = useHasDraft(room.id);

  if (!view) return <p className="muted" role="status">{failed ? 'No se pudo leer el documento.' : 'Cargando…'}</p>;

  const { version, last, sections, file } = view;
  const empty = sections.length === 0;

  return (
    <>
      <div>
        <h2>documento.md</h2>
        <p className="muted">
          {last ? `Versión ${version} · último cambio de ${last.authorName}` : 'Todavía está vacío. Escribilo vos o pedíselo a un agente.'}
        </p>
      </div>
      <div className="row">
        {!empty && <button className="primary" onClick={() => setPlace({ editing: false, section: sections[0]!.title })}>Leer</button>}
        <button className={empty ? 'primary' : 'secondary'} onClick={() => setPlace({ editing: true })}>
          {hasDraft ? 'Seguir con mi borrador' : empty ? 'Escribir' : 'Editar'}
        </button>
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
            <button className="section-title" title="Leer esta sección" onClick={() => setPlace({ editing: false, section: section.title })}>
              {section.title ?? 'Antes del primer título'}
            </button>
            <span className="muted" style={{ color: room.colors[section.author] ?? undefined }}>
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
          <button className="secondary" onClick={() => setHistory(true)}>Historial</button>
        </>
      )}
      <CopyButton text={view.path} label="Copiar ruta del archivo" />
      <Backups roomId={room.id} view={view} load={load} />
      {place && <DocumentWindow roomId={room.id} view={view} start={place} load={load} onClose={() => setPlace(null)} />}
      {history && <DocumentHistory room={room} view={view} load={load} onClose={() => setHistory(false)} />}
    </>
  );
}

const sizeLabel = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

interface BackupsProps {
  roomId: string;
  view: DocumentView;
  load: LoadDocument;
}

function Backups({ roomId, view, load }: BackupsProps) {
  const { busy, problem, run } = useAction();
  const [shown, setShown] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { backups } = view;
  if (backups.length === 0) return null;
  const remove = (chosen: DocumentBackup[]) =>
    run(async () => {
      setConfirming(false);
      await load(() => deleteBackups(roomId, chosen));
    });
  return (
    <>
      <button className="secondary" aria-expanded={shown} onClick={() => setShown(!shown)}>
        Respaldos ({backups.length})
      </button>
      {shown && (
        <section aria-label="Respaldos">
          <p className="muted">
            Copias de documento.md que Salas apartó al actualizarlo, en la misma carpeta. No las borra sola: si otro
            programa seguía escribiendo en el archivo, lo que escribió quedó acá.
          </p>
          <ul className="section-list">
            {backups.map((backup) => (
              <li key={backup.name}>
                <span className="section-title">{backup.name}</span>
                <span className="muted">
                  {displayFormats().dateTime(new Date(backup.modifiedAt))} · {sizeLabel(backup.bytes)}
                </span>
                <CopyButton text={view.path.slice(0, -'documento.md'.length) + backup.name} label="Copiar ruta" />
                <button className="small" disabled={busy} onClick={() => remove([backup])}>
                  Borrar
                </button>
              </li>
            ))}
          </ul>
          <button
            className="small"
            disabled={busy}
            onClick={(event) => {
              if (!confirming) setConfirming(true);
              else if (!isSecondClick(event)) void remove(backups);
            }}
          >
            {confirming ? `Sí, borrar los ${backups.length}` : 'Borrar todos'}
          </button>
          {problem && <p className="error" role="alert">{problem}</p>}
        </section>
      )}
    </>
  );
}

interface ChangedFileProps {
  roomId: string;
  view: DocumentView;
  file: Extract<DocumentFile, { state: 'changed' }>;
  load: LoadDocument;
}

function ChangedFile({ roomId, view, file, load }: ChangedFileProps) {
  const { errors } = useTexts();
  const { busy, problem, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const { fingerprint, content } = file;
  return (
    <section className="warning" aria-labelledby="changed-file-title">
      <h2 id="changed-file-title">El archivo cambió por fuera</h2>
      {content === null ? (
        <p>No se puede traer: {describeProblem(errors, file.problem)}</p>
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
        onClick={(event) => {
          if (!confirming) setConfirming(true);
          else if (!isSecondClick(event)) void run(() => load(() => discardFile(roomId, fingerprint)));
        }}
      >
        {confirming ? 'Sí, perder lo que cambié en el archivo' : 'Descartarlos'}
      </button>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
