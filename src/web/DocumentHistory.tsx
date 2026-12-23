import { useEffect, useState } from 'react';
import { displayFormats } from '../shared/formats.ts';
import type { DocumentVersion, DocumentView, Room } from '../shared/types.ts';
import { fetchComparison, fetchVersions, restoreVersion } from './api.ts';
import { Dialog } from './Dialog.tsx';
import { Diff } from './Diff.tsx';
import { useAction } from './useAction.ts';
import type { LoadDocument } from './useDocument.ts';

interface DocumentHistoryProps {
  room: Room;
  view: DocumentView;
  load: LoadDocument;
  onClose: () => void;
}

interface Selection {
  version: number;
  content: string;
  previousContent: string;
}

export function DocumentHistory({ room: { id: roomId, colors }, view, load, onClose }: DocumentHistoryProps) {
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [selected, setSelected] = useState<Selection | null>(null);
  const { busy, problem, run } = useAction();

  const loadPage = (known: DocumentVersion[]) =>
    run(async () => {
      const page = await fetchVersions(roomId, known.at(-1)?.version);
      setVersions([...known, ...page.versions]);
      setHasMore(page.hasMore);
    });

  useEffect(() => {
    void loadPage([]);
  }, []);

  const select = (version: number) =>
    run(async () => setSelected({ version, ...(await fetchComparison(roomId, version)) }));

  const restore = (version: number) =>
    run(async () => {
      await load(() => restoreVersion(roomId, { version, baseVersion: view.version }));
      onClose();
    });

  return (
    <Dialog titleId="history-title" wide onClose={onClose}>
      <div className="dialog-form">
        <h2 id="history-title">Historial del documento</h2>
        <ul className="version-list">
          {versions.map((item) => (
            <li key={item.version}>
              <button
                className="version"
                aria-expanded={selected?.version === item.version}
                disabled={busy}
                onClick={() => (selected?.version === item.version ? setSelected(null) : select(item.version))}
              >
                <span>
                  Versión {item.version} · <span style={{ color: colors[item.author] ?? undefined }}>{item.authorName}</span>
                  {item.section && ` · ${item.section}`}
                </span>
                <span className="muted">{displayFormats().dateTime(new Date(item.createdAt))} · {item.reason}</span>
              </button>
              {selected?.version === item.version && (
                <>
                  <Diff before={selected.previousContent} after={selected.content} />
                  {item.version !== view.version && (
                    <button className="small" disabled={busy} onClick={() => restore(item.version)}>
                      Volver a la versión {item.version}
                    </button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="row">
          {hasMore && (
            <button className="secondary" disabled={busy} onClick={() => loadPage(versions)}>Ver anteriores</button>
          )}
          <button className="secondary" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </Dialog>
  );
}
