import { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import type { PendingChanges, Room } from '../shared/types.ts';
import { applyChanges, commitChanges, discardChanges } from './api.ts';
import { isSecondClick } from './clicks.ts';
import { FileSearch, type FoundFile } from './FileSearch.tsx';
import { findsFiles, isFindKey } from './findKey.ts';
import { focusFirst } from './focus.ts';
import { LoadFailed } from './LoadFailed.tsx';
import { afterDiscarding, describeRemoved, groupFiles, openFile, startReview, toggleAll, toggleFile, updateReview, whatStops, type Reviewed } from './review.ts';
import { ReviewFile } from './ReviewFile.tsx';
import { ReviewFoot } from './ReviewFoot.tsx';
import { useAction } from './useAction.ts';
import { useChanges } from './useChanges.ts';
import { useTexts } from './useTexts.ts';

interface ReviewProps {
  room: Room;
  // Escondida conserva los archivos abiertos, la posición y el mensaje de commit.
  shown: boolean;
  className: string;
  closeLabel: string;
  onAsk: (name: string, path: string) => void;
  onClose: () => void;
  onDone: () => void;
}

export function Review({ room, shown, className, closeLabel, onAsk, onClose, onDone }: ReviewProps) {
  const t = useTexts().review;
  const { view: latest, load, refresh, failed, retry } = useChanges(room);
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<FoundFile | null>(null);

  useEffect(() => {
    if (!shown) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isFindKey(event) || !findsFiles()) return;
      event.preventDefault();
      searchRef.current!.focus();
      searchRef.current!.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shown]);

  useEffect(() => {
    if (found) document.querySelector('.review-file.found')?.scrollIntoView({ block: 'nearest' });
  }, [found]);

  useEffect(() => {
    // Comparar muchos archivos lleva tiempo: así la pantalla sigue respondiendo.
    if (latest && !reviewed) startTransition(() => setReviewed(startReview(latest)));
  }, [latest]);

  useEffect(() => {
    if (!shown) return;
    titleRef.current?.focus();
    setReviewed((seen) => seen && latest && updateReview(seen, latest));
    if (failed) refresh();
  }, [shown]);

  const gone = latest?.files.length === 0 && (!shown || !reviewed);
  useEffect(() => {
    if (gone) onDone();
  }, [gone]);

  const change = (next: (seen: Reviewed) => Reviewed) => setReviewed((seen) => seen && next(seen));
  const total = reviewed?.view.files.length ?? 0;
  const leaveSearch = () => {
    setFound(null);
    focusFirst(['.review-file.found button', titleRef.current]);
  };
  return (
    <section className={`review${className}`} aria-labelledby="review-title">
      <header className="review-head">
        <div>
          <h2 id="review-title" ref={titleRef} tabIndex={-1}>{total > 0 ? t.titleWithFiles({ count: total }) : t.title}</h2>
          <div className="review-repo" title={room.repo ?? undefined}>{room.repo}</div>
        </div>
        {reviewed && total > 1 && (
          <>
            <FileSearch
              inputRef={searchRef}
              paths={groupFiles(reviewed).flatMap(({ files }) => files.map(({ path }) => path))}
              found={found}
              onFound={setFound}
              onLeave={leaveSearch}
            />
            <button className="plain" onClick={(event) => !isSecondClick(event) && change(toggleAll)}>
              {reviewed.open.length === total ? t.collapseAll : t.expandAll}
            </button>
          </>
        )}
        <button className="plain" onClick={onClose}>{closeLabel}</button>
      </header>
      {latest && reviewed ? (
        <Reviewing
          room={room}
          shown={shown}
          latest={latest}
          reviewed={reviewed}
          found={found}
          onChange={change}
          load={load}
          onAsk={onAsk}
          onDone={onDone}
        />
      ) : failed ? (
        <div className="review-detail"><LoadFailed text={t.unreadable} failed={failed} onRetry={retry} /></div>
      ) : (
        <p className="review-detail" role="status">{t.loading}</p>
      )}
    </section>
  );
}

interface ReviewingProps extends Pick<ReviewProps, 'room' | 'shown' | 'onAsk' | 'onDone'> {
  latest: PendingChanges;
  reviewed: Reviewed;
  found: FoundFile | null;
  onChange: (next: (seen: Reviewed) => Reviewed) => void;
  load: (request: () => Promise<PendingChanges>) => Promise<PendingChanges>;
}

function Reviewing({ room, shown, latest, reviewed, found, onChange, load, onAsk, onDone }: ReviewingProps) {
  const t = useTexts().review;
  const { busy, problem, run } = useAction();
  const filesRef = useRef<HTMLDivElement>(null);
  const { view, open, news } = reviewed;
  const { token } = view;
  const editor = room.participants.find(({ id }) => id === room.editor)?.name;
  const groups = groupFiles(reviewed);
  const { archived, turn, participants } = room;
  const stop = useMemo(() => whatStops({ archived, turn, participants }, view, busy ? view : latest), [archived, turn, participants, view, latest, busy]);
  const blocked = busy || (stop !== null && stop.kind !== 'conflict');

  const order = groups.flatMap(({ files }) => files.map(({ path }) => path));
  // Un cuadro después: recién ahí está en la página lo que cambió.
  const focusFile = (at: number, scroll?: ScrollLogicalPosition) =>
    requestAnimationFrame(() => {
      const sections = filesRef.current?.querySelectorAll('.review-file') ?? [];
      const section = sections[Math.min(at, sections.length - 1)];
      if (scroll) section?.scrollIntoView({ block: scroll });
      section?.querySelector('button')?.focus({ preventScroll: true });
    });
  const refresh = () => {
    if (latest.files.length === 0) return onDone();
    onChange((seen) => updateReview(seen, latest));
    filesRef.current?.scrollTo({ top: 0 });
    focusFile(0);
  };
  const finish = (updated: PendingChanges, discarded = '') => {
    if (updated.files.length === 0) return onDone();
    onChange((seen) => afterDiscarding(seen, discarded, updated));
    focusFile(order.indexOf(discarded), 'nearest');
  };
  const showFile = (path: string) => {
    onChange((seen) => openFile(seen, path));
    focusFile(order.indexOf(path), 'start');
  };

  return (
    <>
      <div ref={filesRef} className="review-files" role="region" aria-label={t.files} tabIndex={0}>
        {news.removed.length > 0 && <p className="review-detail" title={news.removed.join('\n')}>{describeRemoved(news.removed)}</p>}
        {groups.flatMap(({ key, files }) => [
          (groups.length > 1 || files.some(({ path }) => [...news.changed, ...news.added].includes(path))) && (
            <h3 key={`:${key}`} className="review-group">{t.groups[key]} ({files.length})</h3>
          ),
          ...files.map((file) => (
            <ReviewFile
              key={file.path}
              file={file}
              isNew={news.added.includes(file.path)}
              open={open.includes(file.path)}
              found={found?.path === file.path}
              token={token}
              blocked={blocked}
              onToggle={() => onChange((seen) => toggleFile(seen, file.path))}
              onAsk={editor === undefined || archived ? null : () => onAsk(editor, file.path)}
              onDiscard={() => run(async () => finish(await load(() => discardChanges(room.id, token, file.path)), file.path))}
            />
          )),
        ])}
      </div>
      <ReviewFoot
        room={room}
        shown={shown}
        view={view}
        stop={stop}
        busy={busy}
        problem={problem}
        onRefresh={refresh}
        onShowFile={showFile}
        onApply={() => run(async () => finish(await load(() => applyChanges(room.id, token))))}
        onCommit={(message, head) => run(async () => finish(await load(() => commitChanges(room.id, token, message, head))))}
        onDiscardAll={() => run(async () => finish(await load(() => discardChanges(room.id, token))))}
      />
    </>
  );
}
