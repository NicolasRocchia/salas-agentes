import { displayFormats } from '../shared/formats.ts';
import type { Room } from '../shared/types.ts';
import { ChangesMark } from './ChangesMark.tsx';
import { LastRun } from './LastRun.tsx';
import { LoadFailed } from './LoadFailed.tsx';
import { describeProblem } from './problems.ts';
import { useChanges } from './useChanges.ts';
import { useTexts } from './useTexts.ts';

export function ChangesTab({ room, onReview }: { room: Room; onReview: () => void }) {
  const texts = useTexts();
  const t = texts.review;
  const { view, failed, retry } = useChanges(room);
  const editor = room.participants.find(({ id }) => id === room.editor)?.name;

  if (!view) return failed ? <LoadFailed text={t.unreadable} failed={failed} onRetry={retry} /> : <p className="muted" role="status">{t.loading}</p>;

  const { files } = view;
  return (
    <>
      <div>
        <h2>{t.title}</h2>
        <p className="muted">
          {files.length > 0 ? t.tab.unapplied({ count: files.length }) : editor ? t.tab.noneAskEditor({ name: editor }) : t.tab.none}
        </p>
        <ChangesMark room={room} />
        {files.length > 0 && room.proposal && <p className="muted">{t.tab.proposed({ name: room.proposal.by })}</p>}
      </div>
      {files.length > 0 && (
        <>
          <ul className="section-list">
            {files.map((file) => (
              <li key={file.path} className="change">
                <span className="mono">{file.path}</span>
                <span className="muted">{t.tab.kinds[file.kind]} · {displayFormats().list(file.authors)}</span>
                {file.conflict && <span className="error">{t.conflict({ reason: describeProblem(texts.errors, file.conflict) })}</span>}
                {file.sensitive && <span className="sensitive">{t.tab.sensitive}</span>}
              </li>
            ))}
          </ul>
          <button className="primary" onClick={onReview}>{t.tab.open}</button>
        </>
      )}
      <LastRun room={room} token={view.token} />
    </>
  );
}
