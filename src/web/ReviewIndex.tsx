import { useMemo, type ReactNode } from 'react';
import { diffLines } from '../shared/diff.ts';
import type { PendingChange } from '../shared/types.ts';
import { countLines, describeRemoved, groupFiles, splitPath, whyLook, type Reviewed } from './review.ts';
import { useTexts } from './useTexts.ts';

interface ReviewIndexProps {
  reviewed: Reviewed;
  search: ReactNode;
  onPick: (path: string) => void;
}

export function ReviewIndex({ reviewed, search, onPick }: ReviewIndexProps) {
  const t = useTexts().review;
  const { current, news } = reviewed;
  const groups = groupFiles(reviewed);
  return (
    <nav className="review-index" aria-label={t.files}>
      {search}
      {news.removed.length > 0 && <p className="muted" title={news.removed.join('\n')}>{describeRemoved(news.removed)}</p>}
      {groups.map(({ key, files }) => (
        <div key={key} className="review-group">
          {(groups.length > 1 || key === 'fresh') && <h3>{t.groups[key]} ({files.length})</h3>}
          <ul>
            {files.map((file) => (
              <li key={file.path}>
                <IndexRow file={file} isNew={news.added.includes(file.path)} current={file.path === current} onPick={() => onPick(file.path)} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function IndexRow({ file, isNew, current, onPick }: { file: PendingChange; isNew: boolean; current: boolean; onPick: () => void }) {
  const t = useTexts().review.file;
  const { path, before, after, conflict } = file;
  const { added, removed } = useMemo(() => countLines(diffLines(before, after)), [before, after]);
  const { folder, name } = splitPath(path);
  const notes = [...(isNew ? [t.added] : []), ...whyLook(file)];
  return (
    <button className="review-row" aria-current={current || undefined} title={path} onClick={onPick}>
      <span className="review-path"><span><bdi dir="ltr">{folder}</bdi></span><span>{name}</span></span>
      <span className="review-count"><span>+{added}</span> <span>−{removed}</span></span>
      {notes.length > 0 && <span className={conflict ? 'review-notes danger' : 'review-notes sensitive'}>{notes.join(' · ')}</span>}
    </button>
  );
}
