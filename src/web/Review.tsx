import { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { PendingChanges, Room } from '../shared/types.ts';
import { applyChanges, commitChanges, discardChanges } from './api.ts';
import { FileSearch } from './FileSearch.tsx';
import { findsFiles, isFindKey } from './findKey.ts';
import { focusFirst } from './focus.ts';
import { LoadFailed } from './LoadFailed.tsx';
import { afterDiscarding, inOrder, showFile, startReview, updateReview, whatStops, type Reviewed } from './review.ts';
import { ReviewFile } from './ReviewFile.tsx';
import { ReviewFoot } from './ReviewFoot.tsx';
import { ReviewIndex } from './ReviewIndex.tsx';
import { useAction } from './useAction.ts';
import { useChanges } from './useChanges.ts';
import { useTexts } from './useTexts.ts';

const CURRENT_ROW = '.review-index [aria-current]';
const CURRENT_FILE = '.review-file h3';

interface ReviewProps {
  room: Room;
  // Escondida conserva el archivo a la vista, la posición y el mensaje de commit.
  shown: boolean;
  startsInCommit: boolean;
  className: string;
  closeLabel: string;
  onAsk: (name: string, path: string) => void;
  onClose: () => void;
  onDone: () => void;
}

export function Review({ room, shown, startsInCommit, className, closeLabel, onAsk, onClose, onDone }: ReviewProps) {
  const t = useTexts().review;
  const { view: latest, load, refresh, failed, retry } = useChanges(room);
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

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

  const total = reviewed?.view.files.length ?? 0;
  return (
    <section className={`review${className}`} aria-labelledby="review-title">
      <header className="review-head">
        <div>
          <h2 id="review-title" ref={titleRef} tabIndex={-1}>{total > 0 ? t.titleWithFiles({ count: total }) : t.title}</h2>
          <div className="review-repo" title={room.repo ?? undefined}>{room.repo}</div>
        </div>
        <button className="plain" onClick={onClose}>{closeLabel}</button>
      </header>
      {latest && reviewed ? (
        <Reviewing
          room={room}
          shown={shown}
          startsInCommit={startsInCommit}
          latest={latest}
          reviewed={reviewed}
          searchRef={searchRef}
          onChange={(next) => setReviewed((seen) => seen && next(seen))}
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

interface ReviewingProps extends Pick<ReviewProps, 'room' | 'shown' | 'startsInCommit' | 'onAsk' | 'onDone'> {
  latest: PendingChanges;
  reviewed: Reviewed;
  searchRef: RefObject<HTMLInputElement | null>;
  onChange: (next: (seen: Reviewed) => Reviewed) => void;
  load: (request: () => Promise<PendingChanges>) => Promise<PendingChanges>;
}

function Reviewing({ room, shown, startsInCommit, latest, reviewed, searchRef, onChange, load, onAsk, onDone }: ReviewingProps) {
  const { busy, problem, run } = useAction();
  const mainRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLDivElement>(null);
  const { view, current, news } = reviewed;
  const { token } = view;
  const editor = room.participants.find(({ id }) => id === room.editor)?.name;
  const { archived, turn, participants } = room;
  const stop = useMemo(() => whatStops({ archived, turn, participants }, view, busy ? view : latest), [archived, turn, participants, view, latest, busy]);
  const blocked = busy || (stop !== null && stop.kind !== 'conflict');

  const order = inOrder(reviewed);
  const file = view.files.find(({ path }) => path === current);
  useLayoutEffect(() => {
    // Según el lugar que haya, se desplaza uno o el otro.
    for (const { current: box } of [mainRef, fileRef]) box?.scrollTo({ top: 0 });
    document.querySelector(CURRENT_ROW)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  // Un cuadro después: recién ahí está en la página lo que cambió.
  const focusNext = (...targets: string[]) => requestAnimationFrame(() => focusFirst(targets));
  const refresh = () => {
    if (latest.files.length === 0) return onDone();
    onChange((seen) => updateReview(seen, latest));
    focusNext(CURRENT_ROW, CURRENT_FILE);
  };
  const finish = (updated: PendingChanges, discarded = '') => {
    if (updated.files.length === 0) return onDone();
    onChange((seen) => afterDiscarding(seen, discarded, updated));
    focusNext(CURRENT_ROW, CURRENT_FILE);
  };
  const pick = (path: string) => onChange((seen) => showFile(seen, path));
  const goTo = (path: string) => {
    pick(path);
    focusNext(CURRENT_FILE);
  };

  return (
    <div className="review-body">
      {order.length > 1 && (
        <ReviewIndex
          reviewed={reviewed}
          search={<FileSearch inputRef={searchRef} paths={order} current={current} onFound={pick} onLeave={() => focusFirst([CURRENT_ROW])} />}
          onPick={pick}
        />
      )}
      <div ref={mainRef} className="review-main">
        <div ref={fileRef} className="review-files" role="region" aria-label={current} tabIndex={0}>
          {file && (
            <ReviewFile
              key={current}
              file={file}
              isNew={news.added.includes(current)}
              next={order[order.indexOf(current) + 1] ?? null}
              token={token}
              blocked={blocked}
              onNext={goTo}
              onAsk={editor === undefined || archived ? null : () => onAsk(editor, current)}
              onDiscard={() => run(async () => finish(await load(() => discardChanges(room.id, token, current)), current))}
            />
          )}
        </div>
        <ReviewFoot
          room={room}
          shown={shown}
          startsInCommit={startsInCommit}
          view={view}
          stop={stop}
          busy={busy}
          problem={problem}
          onRefresh={refresh}
          onShowFile={goTo}
          onApply={() => run(async () => finish(await load(() => applyChanges(room.id, token))))}
          onCommit={(message, head) => run(async () => finish(await load(() => commitChanges(room.id, token, message, head))))}
          onDiscardAll={() => run(async () => finish(await load(() => discardChanges(room.id, token))))}
        />
      </div>
    </div>
  );
}
