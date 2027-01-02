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
import { LoadFailed } from './LoadFailed.tsx';
import { describeProblem } from './problems.ts';
import { useAction } from './useAction.ts';
import { useDocument, type LoadDocument } from './useDocument.ts';
import { useTexts } from './useTexts.ts';

const FILE_NAME = 'documento.md';

export function DocumentTab({ room }: { room: Room }) {
  const t = useTexts().document;
  const { view, failed, retry, load } = useDocument(room.id, room.documentVersion);
  const [place, setPlace] = useState<DocumentPlace | null>(null);
  const [history, setHistory] = useState(false);
  const { busy, problem, run } = useAction();
  const hasDraft = useHasDraft(room.id);

  if (!view) return failed ? <LoadFailed text={t.unreadable} failed={failed} onRetry={retry} /> : <p className="muted" role="status">{t.loading}</p>;

  const { version, last, sections, file } = view;
  const empty = sections.length === 0;

  return (
    <>
      <div>
        <h2>{FILE_NAME}</h2>
        <p className="muted">{last ? t.lastChange({ version, name: last.authorName }) : t.empty}</p>
      </div>
      <div className="row">
        {!empty && <button className="primary" onClick={() => setPlace({ editing: false, section: sections[0]!.title })}>{t.read}</button>}
        {!room.archived && (
          <button className={empty ? 'primary' : 'secondary'} onClick={() => setPlace({ editing: true })}>
            {hasDraft ? t.resumeDraft : empty ? t.write : t.edit}
          </button>
        )}
      </div>
      {!room.archived && file.state === 'changed' && <ChangedFile roomId={room.id} view={view} file={file} load={load} />}
      {file.state === 'outdated' && <p className="muted" role="status">{t.fileOutdated}</p>}
      <ul className="section-list">
        {sections.map((section) => (
          <li key={section.title ?? ''}>
            <button className="section-title" title={t.readSection} onClick={() => setPlace({ editing: false, section: section.title })}>
              {section.title ?? t.beforeFirstTitle}
            </button>
            <span className="muted" style={{ color: room.colors[section.author] ?? undefined }}>
              {section.version === version ? t.changedJustNow({ name: section.authorName }) : section.authorName}
            </span>
          </li>
        ))}
      </ul>
      {last && (
        <section className="last-change" aria-labelledby="last-change-title">
          <h2 id="last-change-title">{t.lastChangeTitle}</h2>
          <p className="muted">{last.reason}</p>
          <Diff before={view.previousContent} after={view.content} />
        </section>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
      {last && (
        <>
          {!room.archived && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                run(() => load(() => restoreVersion(room.id, { version: version - 1, baseVersion: version })))
              }
            >
              {version === 1 ? t.undoToEmpty : t.backToVersion({ version: version - 1 })}
            </button>
          )}
          <button className="secondary" onClick={() => setHistory(true)}>{t.openHistory}</button>
        </>
      )}
      <CopyButton text={view.path} label={t.copyFilePath} />
      {!room.archived && <Backups roomId={room.id} view={view} load={load} />}
      {place && <DocumentWindow room={room} view={view} start={place} load={load} onClose={() => setPlace(null)} />}
      {history && <DocumentHistory room={room} view={view} load={load} onClose={() => setHistory(false)} />}
    </>
  );
}

interface BackupsProps {
  roomId: string;
  view: DocumentView;
  load: LoadDocument;
}

function Backups({ roomId, view, load }: BackupsProps) {
  const t = useTexts().document.backups;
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
  const size = (bytes: number) => (bytes < 1024 ? t.bytes({ size: bytes }) : t.kilobytes({ size: (bytes / 1024).toFixed(1) }));
  return (
    <>
      <button className="secondary" aria-expanded={shown} onClick={() => setShown(!shown)}>
        {t.toggle({ count: backups.length })}
      </button>
      {shown && (
        <section aria-label={t.label}>
          <p className="muted">{t.help({ file: FILE_NAME })}</p>
          <ul className="section-list backups">
            {backups.map((backup) => (
              <li key={backup.name}>
                <span className="section-title">{backup.name}</span>
                <span className="muted">
                  {displayFormats().dateTime(new Date(backup.modifiedAt))} · {size(backup.bytes)}
                </span>
                <CopyButton text={view.path.slice(0, -FILE_NAME.length) + backup.name} label={t.copyPath} />
                <button className="small" disabled={busy} onClick={() => remove([backup])}>
                  {t.remove}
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
            {confirming ? t.confirmRemoveAll({ count: backups.length }) : t.removeAll}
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
  const texts = useTexts();
  const t = texts.document.changedFile;
  const { busy, problem, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const { fingerprint } = file;
  return (
    <section className="warning" aria-labelledby="changed-file-title">
      <h2 id="changed-file-title">{t.title}</h2>
      {file.content === null ? (
        <p>{t.cannotBring({ reason: describeProblem(texts.errors, file.problem) })}</p>
      ) : (
        <>
          <p>{t.preview}</p>
          <Diff before={view.content} after={file.content} />
          <button
            className="small"
            disabled={busy}
            onClick={() => run(() => load(() => importFile(roomId, { fingerprint, baseVersion: view.version })))}
          >
            {t.bring}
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
        {confirming ? t.confirmDiscard : t.discard}
      </button>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
