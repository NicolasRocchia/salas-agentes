import { useEffect, useRef, useState } from 'react';
import { offsetOf, titleAt } from '../shared/sections.ts';
import type { DocumentView } from '../shared/types.ts';
import { fetchDocument, saveDocument } from './api.ts';
import { Diff } from './Diff.tsx';
import type { DocumentPlace } from './DocumentWindow.tsx';
import { readDraft, writeDraft, type Draft } from './draft.ts';
import { useAction } from './useAction.ts';
import type { LoadDocument } from './useDocument.ts';
import { useSettledClicks } from './useSettledClicks.ts';

interface DocumentEditorProps {
  roomId: string;
  // La versión que la persona estaba leyendo: de ahí parte si no tiene un borrador.
  from: DocumentView;
  latest: DocumentView;
  section: DocumentPlace['section'];
  load: LoadDocument;
  onRead: (section: string | null) => void;
  onSaved: (saved: DocumentView, section: string | null) => void;
  onClose: () => void;
}

const draftOf = ({ content, version }: DocumentView): Draft => ({
  text: content,
  baseContent: content,
  baseVersion: version,
});

function startAt({ text, baseContent }: Draft, section: DocumentPlace['section']): number {
  if (section !== undefined || text === baseContent) return offsetOf(text, section ?? null);
  let change = 0;
  while (change < text.length && text[change] === baseContent[change]) change++;
  return change;
}

export function DocumentEditor({ roomId, from, latest, section, load, onRead, onSaved, onClose }: DocumentEditorProps) {
  const [draft, setDraft] = useState(() => readDraft(roomId) ?? draftOf(from));
  // Lleva la versión: si llega otra, hay que volver a confirmar.
  const [discarding, setDiscarding] = useState<number | null>(null);
  const { busy, problem, run } = useAction();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const ignoreUnsettled = useSettledClicks(buttonsRef, `${latest.version}`);
  const outdated = draft.baseVersion < latest.version;
  const edited = draft.text !== draft.baseContent;
  const confirming = discarding === latest.version;

  // Un cuadro después: recién ahí la ventana está abierta y el campo tiene el texto nuevo. Al recibir el foco, se desplaza hasta el cursor.
  const placeCaret = (offset: number) =>
    requestAnimationFrame(() => {
      textRef.current?.setSelectionRange(offset, offset);
      textRef.current?.focus();
    });
  useEffect(() => {
    const frame = placeCaret(startAt(draft, section));
    return () => cancelAnimationFrame(frame);
  }, []);

  const change = (next: Draft) => {
    setDraft(next);
    setDiscarding(null);
    writeDraft(roomId, next);
  };
  const sectionHere = () => titleAt(draft.text, textRef.current!.selectionStart);
  const startOver = () => {
    const next = draftOf(latest);
    placeCaret(offsetOf(next.text, sectionHere()));
    change(next);
  };

  const save = (baseVersion: number) => {
    const here = sectionHere();
    return run(async () => {
      let saved: DocumentView;
      try {
        saved = await load(() => saveDocument(roomId, { content: draft.text, baseVersion }));
      } catch (error) {
        // Si fue un conflicto, hace falta la versión nueva para mostrar qué cambió.
        load(() => fetchDocument(roomId)).catch(() => {});
        throw error;
      }
      // Si cerró antes de la respuesta, pudo volver a abrirlo y seguir escribiendo.
      const kept = readDraft(roomId);
      if (kept?.text === draft.text && kept.baseVersion === draft.baseVersion) writeDraft(roomId, null);
      onSaved(saved, here);
    });
  };

  return (
    <>
      <div className="reader-head">
        <h2 id="document-title">Editar · versión {draft.baseVersion}</h2>
        <button className="plain" disabled={busy} onClick={() => onRead(sectionHere())}>Volver a leer</button>
        <button className="plain" onClick={onClose}>Cerrar</button>
      </div>
      <div className="editor">
        <label htmlFor="document-text">Cada línea que empieza con ## abre una sección.</label>
        <textarea
          id="document-text"
          ref={textRef}
          className="mono"
          value={draft.text}
          readOnly={busy}
          spellCheck={false}
          onChange={(event) => change({ ...draft, text: event.target.value })}
        />
        {outdated && (
          <div className="warning">
            <p role="alert">
              {edited
                ? `El documento pasó a la versión ${latest.version}. Esto es lo que cambió; si guardás, tu texto lo reemplaza.`
                : `El documento pasó a la versión ${latest.version}.`}
            </p>
            <Diff before={draft.baseContent} after={latest.content} />
          </div>
        )}
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="row">
          <div ref={buttonsRef} className="editor-buttons" onClickCapture={ignoreUnsettled}>
            {outdated ? (
              <>
                {edited && (
                  <button className="secondary" disabled={busy} onClick={() => save(latest.version)}>
                    Reemplazar con mi texto
                  </button>
                )}
                <button
                  className={edited ? 'secondary' : 'primary'}
                  disabled={busy}
                  onClick={() => (edited && !confirming ? setDiscarding(latest.version) : startOver())}
                >
                  {!edited ? 'Ver la versión nueva' : confirming ? 'Sí, perder mi borrador' : 'Descartar mi borrador'}
                </button>
              </>
            ) : (
              <button className="primary" disabled={busy || !edited} onClick={() => save(draft.baseVersion)}>
                Guardar
              </button>
            )}
          </div>
          {edited && <p className="muted">Si salís sin guardar, tu borrador queda en esta PC.</p>}
        </div>
      </div>
    </>
  );
}
