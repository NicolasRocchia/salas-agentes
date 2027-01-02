import type { PendingChange, Room, Run } from '../shared/types.ts';
import { answerRun, approveRun } from './api.ts';
import { Command } from './Command.tsx';
import { LoadFailed } from './LoadFailed.tsx';
import { useAction } from './useAction.ts';
import { useChanges } from './useChanges.ts';
import { useTexts } from './useTexts.ts';

const MAX_LISTED = 8;

interface RunRequestProps {
  room: Room;
  run: Run;
  onReview: () => void;
  onSolved?: (how: 'ran' | 'rejected') => void;
}

export function RunRequest({ room, run, onReview, onSolved }: RunRequestProps) {
  const { runRequest: t, review } = useTexts();
  const { busy, problem, run: act } = useAction();
  const { view, failed, retry } = useChanges(room);
  const files = view?.files ?? [];
  const listed = files.length > MAX_LISTED ? files.filter(({ sensitive }) => sensitive) : files;
  const stale = run.repoVersion !== room.repoVersion;

  const answer = (how: 'ran' | 'rejected', send: () => Promise<unknown>) => {
    if (busy) return;
    void act(async () => {
      await send();
      onSolved?.(how);
    });
  };

  return (
    <div className="turn-body">
      <div className="run-requested"><Command text={run.command} /></div>
      <p>{t.reason({ reason: run.reason ?? '' })}</p>
      {stale ? (
        <p className="error">{t.stale}</p>
      ) : (
        <>
          <p className="muted">{view && files.length === 0 ? t.copyOnly : t.copyWith}</p>
          {listed.length > 0 && <RunFiles files={listed} />}
          {listed.length < files.length && (
            <details>
              <summary>{t.seeAll({ count: files.length })}</summary>
              <RunFiles files={files} />
            </details>
          )}
          {failed && <LoadFailed text={review.unreadable} failed={failed} onRetry={retry} />}
          <p className="muted">{t.user}</p>
        </>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="turn-actions">
        <button
          className="primary approve"
          disabled={stale || !view}
          aria-disabled={busy}
          data-commits
          onClick={() => answer('ran', () => approveRun(room.id, run.id, view!.token))}
        >
          {t.run}
        </button>
        <button className="secondary" aria-disabled={busy} data-commits onClick={() => answer('rejected', () => answerRun(room.id, run.id, 'reject'))}>
          {t.reject}
        </button>
        {files.length > 0 && <button className="plain" onClick={onReview}>{t.seeChanges}</button>}
      </div>
    </div>
  );
}

function RunFiles({ files }: { files: PendingChange[] }) {
  const { runRequest: t } = useTexts();
  return (
    <ul className="run-files">
      {files.map(({ path, sensitive }) => (
        <li key={path}>
          <span className="mono">{path}</span>
          {sensitive && <span className="sensitive">{` · ${t.sensitive}`}</span>}
        </li>
      ))}
    </ul>
  );
}
