import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { diffLines } from '../shared/diff.ts';
import { calledByApplying } from '../shared/recipients.ts';
import type { PendingChanges, Room } from '../shared/types.ts';
import { applyChanges, discardChanges } from './api.ts';
import { ChangesMark } from './ChangesMark.tsx';
import { NumberedDiff } from './Diff.tsx';
import { writeCommitDrafts } from './draft.ts';
import { LoadFailed } from './LoadFailed.tsx';
import { appliesDirectly, countLines, describeEffect, whatStops, whyLook } from './review.ts';
import { useAction } from './useAction.ts';
import { useChanges } from './useChanges.ts';
import { useTexts } from './useTexts.ts';

const MAX_LISTED = 5;

export type OpenChanges = (options: { commit: boolean }) => void;

interface ChangeCardProps {
  room: Room;
  onReview: OpenChanges;
  onAsk: (name: string, path: string) => void;
  onSolved?: (how: 'applied' | 'discarded') => void;
}

export function ChangeCard({ room, onReview, onAsk, onSolved }: ChangeCardProps) {
  const t = useTexts();
  const { view: latest, failed, retry } = useChanges(room);
  // Lo que la persona tiene delante. No cambia solo: aplicar manda esta versión, y no una que no llegó a ver.
  const [seen, setSeen] = useState<PendingChanges | null>(null);
  if (latest && !seen) setSeen(latest);
  const { changesMark } = room;
  const direct = useMemo(() => seen !== null && appliesDirectly(seen, changesMark), [seen, changesMark?.state]);

  if (!seen || !latest) {
    return (
      <div className="turn-body">
        {failed ? <LoadFailed text={t.review.unreadable} failed={failed} onRetry={retry} /> : <p className="muted" role="status">{t.review.loading}</p>}
      </div>
    );
  }
  return direct ? (
    <DirectChange room={room} seen={seen} latest={latest} onUpdate={() => setSeen(latest)} onReview={onReview} onAsk={onAsk} onSolved={onSolved} />
  ) : (
    <ChangeList room={room} view={latest} onReview={onReview} />
  );
}

function ChangeList({ room, view, onReview }: { room: Room; view: PendingChanges; onReview: OpenChanges }) {
  const { changeCard: t } = useTexts();
  const listed = view.files.slice(0, MAX_LISTED);
  const more = view.files.length - listed.length;
  return (
    <div className="turn-body">
      <ul className="turn-files">
        {listed.map((file) => {
          const notes = whyLook(file);
          return (
            <li key={file.path}>
              <span className="mono">{file.path}</span>
              {notes.length > 0 && <span className={file.conflict ? 'danger' : 'sensitive'}>{notes.join(' · ')}</span>}
            </li>
          );
        })}
      </ul>
      {more > 0 && <p className="muted">{t.more({ count: more })}</p>}
      <ChangesMark room={room} />
      <div className="turn-actions">
        <button className="primary" onClick={() => onReview({ commit: false })}>{t.review}</button>
      </div>
    </div>
  );
}

interface DirectChangeProps extends ChangeCardProps {
  seen: PendingChanges;
  latest: PendingChanges;
  onUpdate: () => void;
}

function DirectChange({ room, seen, latest, onUpdate, onReview, onAsk, onSolved }: DirectChangeProps) {
  const { changeCard: t, review } = useTexts();
  const { busy, problem, run } = useAction();
  const [open, setOpen] = useState(true);
  // Lleva el token: si se actualiza el cambio, hay que volver a confirmar.
  const [discarding, setDiscarding] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef(false);
  const { token } = seen;
  const file = seen.files[0]!;
  const lines = useMemo(() => diffLines(file.before, file.after), [file]);
  const { added, removed } = countLines(lines);
  const { archived, turn, participants } = room;
  const stop = useMemo(() => whatStops({ archived, turn, participants }, seen, busy ? seen : latest), [archived, turn, participants, seen, latest, busy]);
  const editor = participants.find(({ id }) => id === room.editor)?.name;
  const { called } = calledByApplying(room);
  const effect = describeEffect(seen.files);
  const confirming = open && discarding === token;

  useEffect(() => {
    if (confirming || !keepRef.current) return;
    keepRef.current = false;
    bodyRef.current?.querySelector<HTMLElement>('[data-opens="discard"]')?.focus();
  }, [confirming]);
  const keep = () => {
    keepRef.current = true;
    setDiscarding(null);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !confirming) return;
    event.stopPropagation();
    keep();
  };
  const send = (how: 'applied' | 'discarded', request: () => Promise<PendingChanges>) => {
    if (busy || stop) return;
    void run(async () => {
      const left = await request();
      if (left.files.length === 0) writeCommitDrafts(room.id, { draft: null, replaced: null });
      onSolved?.(how);
    });
  };

  const stopped =
    stop?.kind === 'turn' ? (stop.name === null ? review.foot.turnOfSomeone : review.foot.turn({ name: stop.name }))
    : stop?.kind === 'archived' ? review.foot.archived
    : null;

  return (
    <div ref={bodyRef} className="turn-body" onKeyDown={onKeyDown}>
      <div className="turn-file">
        <span className="mono">{file.path}</span>
        <span className="review-count"><span>+{added}</span> <span>−{removed}</span></span>
        <button className="plain" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t.hide : t.show}</button>
      </div>
      <p><bdi>{file.reason}</bdi></p>
      {open && <NumberedDiff lines={lines} />}
      <ChangesMark room={room} />
      <p role="status" className={stop || confirming ? undefined : 'muted'}>
        {stop?.kind === 'news' ? (
          <>{`${t.moved} `}<button className="small" onClick={onUpdate}>{t.update}</button></>
        ) : (
          stopped ?? (confirming ? <strong>{t.question}</strong> : called && !room.paused ? review.foot.appliesAndTells({ effect, name: called.name }) : review.foot.applies({ effect }))
        )}
      </p>
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="turn-actions">
        {!open && <button className="primary" onClick={() => onReview({ commit: false })}>{t.review}</button>}
        {confirming && (
          <>
            <button className="secondary danger" disabled={stop !== null} aria-disabled={busy} data-commits onClick={() => send('discarded', () => discardChanges(room.id, token))}>
              {t.confirmDiscard}
            </button>
            <button className="secondary" autoFocus onClick={keep}>{t.keep}</button>
          </>
        )}
        {open && !confirming && (
          <>
            <button className="primary approve" disabled={stop !== null} aria-disabled={busy} data-commits onClick={() => send('applied', () => applyChanges(room.id, token))}>
              {review.foot.apply}
            </button>
            <button className="secondary" aria-disabled={busy} onClick={() => !busy && onReview({ commit: true })}>{review.foot.openCommit}</button>
            <span className="row turn-aside">
              {editor !== undefined && <button className="plain" onClick={() => onAsk(editor, file.path)}>{t.ask}</button>}
              <button className="plain danger" data-opens="discard" disabled={stop !== null} aria-disabled={busy} onClick={() => !busy && setDiscarding(token)}>{t.discard}</button>
            </span>
          </>
        )}
      </div>
    </div>
  );
}
