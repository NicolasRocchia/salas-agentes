import { useState } from 'react';
import type { DocumentView } from '../shared/types.ts';
import { fetchDocument, saveDocument } from './api.ts';
import { Dialog } from './Dialog.tsx';
import { Diff } from './Diff.tsx';
import { readDraft, writeDraft, type Draft } from './draft.ts';
import { useAction } from './useAction.ts';

interface DocumentEditorProps {
  roomId: string;
  view: DocumentView;
  load: (request: () => Promise<DocumentView>) => Promise<void>;
  onClose: () => void;
}

const draftOf = ({ content, version }: DocumentView): Draft => ({
  text: content,
  baseContent: content,
  baseVersion: version,
});

export function DocumentEditor({ roomId, view, load, onClose }: DocumentEditorProps) {
  const [draft, setDraft] = useState(() => readDraft(roomId) ?? draftOf(view));
  const { busy, problem, run } = useAction();
  const outdated = draft.baseVersion !== view.version;
  const edited = draft.text !== draft.baseContent;

  const change = (next: Draft) => {
    setDraft(next);
    writeDraft(roomId, next);
  };

  const save = (baseVersion: number) =>
    run(async () => {
      try {
        await load(() => saveDocument(roomId, { content: draft.text, baseVersion }));
      } catch (error) {
        // Si fue un conflicto, hace falta la versión nueva para mostrar qué cambió.
        load(() => fetchDocument(roomId)).catch(() => {});
        throw error;
      }
      writeDraft(roomId, null);
      onClose();
    });

  return (
    <Dialog titleId="editor-title" wide onClose={onClose}>
      <div className="dialog-form">
        <h2 id="editor-title">Documento · versión {draft.baseVersion}</h2>
        <label htmlFor="document-text">Cada línea que empieza con ## abre una sección.</label>
        <textarea
          id="document-text"
          className="document-text mono"
          value={draft.text}
          readOnly={busy}
          spellCheck={false}
          onChange={(event) => change({ ...draft, text: event.target.value })}
        />
        {outdated && (
          <div className="warning">
            <p role="alert">
              {edited
                ? `Mientras editabas, el documento pasó a la versión ${view.version}. Esto es lo que cambió; si guardás, tu texto lo reemplaza.`
                : `El documento pasó a la versión ${view.version}.`}
            </p>
            <Diff before={draft.baseContent} after={view.content} />
          </div>
        )}
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="row">
          {outdated ? (
            <>
              {edited && (
                <button className="secondary" disabled={busy} onClick={() => save(view.version)}>
                  Reemplazar con mi texto
                </button>
              )}
              <button className={edited ? 'secondary' : 'primary'} disabled={busy} onClick={() => change(draftOf(view))}>
                {edited ? 'Descartar mi borrador' : 'Ver la versión nueva'}
              </button>
            </>
          ) : (
            <button className="primary" disabled={busy || !edited} onClick={() => save(draft.baseVersion)}>
              Guardar
            </button>
          )}
          <button className="secondary" onClick={onClose}>Cerrar</button>
        </div>
        {edited && <p className="muted">Si cerrás, tu borrador queda guardado en esta pestaña del navegador.</p>}
      </div>
    </Dialog>
  );
}
