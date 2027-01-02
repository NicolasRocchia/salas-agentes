import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { calledByApplying } from '../shared/recipients.ts';
import { MAX_COMMIT_CHARS, type PendingChanges, type Room } from '../shared/types.ts';
import { ChangesMark } from './ChangesMark.tsx';
import { readCommitDrafts, writeCommitDrafts, type CommitDraft, type CommitDrafts } from './draft.ts';
import { describeEffect, describeNews, laterProposal, type Stop } from './review.ts';
import { Rich } from './Rich.tsx';
import { useSettledClicks } from './useSettledClicks.ts';
import { useTexts } from './useTexts.ts';

interface ReviewFootProps {
  room: Room;
  shown: boolean;
  startsInCommit: boolean;
  view: PendingChanges;
  stop: Stop | null;
  busy: boolean;
  problem: string;
  onRefresh: () => void;
  onShowFile: (path: string) => void;
  onApply: () => void;
  onCommit: (message: string, head: string) => void;
  onDiscardAll: () => void;
}

export function ReviewFoot({ room, shown, startsInCommit, view, stop, busy, problem, onRefresh, onShowFile, onApply, onCommit, onDiscardAll }: ReviewFootProps) {
  const t = useTexts().review.foot;
  const { files, head, token } = view;
  const [committing, setCommitting] = useState(startsInCommit);
  // Lleva el token: si los cambios se actualizan, hay que volver a confirmar.
  const [discarding, setDiscarding] = useState<string | null>(null);
  const mode = committing ? 'commit' : discarding === token ? 'discard' : 'actions';
  // Mientras la persona no escriba, el campo sigue a la propuesta del agente.
  const [{ draft, replaced }, setDrafts] = useState(() => readCommitDrafts(room.id));
  // La propuesta vale para una versión de los cambios: descartar un archivo la borra de la sala.
  const lastProposalRef = useRef(room.proposal);
  if (room.proposal) lastProposalRef.current = room.proposal;
  const proposal = lastProposalRef.current;
  const message = draft?.text ?? proposal?.message ?? '';
  const later = laterProposal(draft, room.proposal);
  const footRef = useRef<HTMLElement>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const ignoreUnsettled = useSettledClicks(buttonsRef, token);
  const { called } = calledByApplying(room);

  const showActions = () => {
    setCommitting(false);
    setDiscarding(null);
    // Un campo que quedó vacío no se guarda, y vuelve a seguir a la propuesta.
    setDrafts(readCommitDrafts(room.id));
  };
  useEffect(() => {
    showActions();
    setCommitting(shown && startsInCommit);
  }, [shown]);
  // En una ventana baja, el pie queda debajo del archivo.
  useEffect(() => {
    if (mode !== 'actions') buttonsRef.current?.scrollIntoView({ block: 'nearest' });
  }, [mode]);

  const goBack = () => {
    showActions();
    requestAnimationFrame(() => footRef.current?.querySelector<HTMLElement>(`[data-opens="${mode}"]`)?.focus());
  };
  const keep = (next: CommitDrafts) => {
    setDrafts(next);
    writeCommitDrafts(room.id, next);
  };
  const write = (text: string) => keep({ draft: { text, over: draft ? draft.over : (proposal?.message ?? null) }, replaced });
  const switchTo = (next: CommitDraft | null) => {
    keep({ draft: next, replaced: draft });
    document.getElementById('commit-message')?.focus();
  };
  // Si la persona ya había retocado esa propuesta, vuelve su versión.
  const takeLater = () => switchTo(replaced?.over === later?.message ? replaced : null);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || mode === 'actions') return;
    event.stopPropagation();
    goBack();
  };

  const canDiscard = stop === null || stop.kind === 'conflict';
  const stopped = stop && !(mode === 'discard' && canDiscard) && (
    <StopText stop={stop} left={files.length} onRefresh={onRefresh} onShowFile={onShowFile} />
  );
  const whyNotCommit = room.blind ? t.noCommitBlind : head === null ? t.noCommitGit : null;
  const effect = describeEffect(files);

  return (
    <footer ref={footRef} className="review-foot" onKeyDown={onKeyDown}>
      {mode !== 'discard' && <ChangesMark room={room} />}
      {mode === 'commit' && (
        <>
          <label htmlFor="commit-message">
            {draft !== null || !proposal ? t.message : room.proposal ? t.messageBy({ name: proposal.by }) : t.messageByBefore({ name: proposal.by })}
          </label>
          <textarea
            id="commit-message"
            className="mono"
            rows={2}
            autoFocus
            maxLength={MAX_COMMIT_CHARS}
            value={message}
            readOnly={busy}
            onChange={(event) => write(event.target.value)}
          />
          {later && (
            <p>
              {`${t.later({ name: later.by, message: later.message.split('\n')[0]! })} `}
              <button className="small" disabled={busy} onClick={takeLater}>{t.useLater}</button>
            </p>
          )}
          {!later && replaced && (
            <p><button className="small" disabled={busy} onClick={() => switchTo(replaced)}>{t.backToMine}</button></p>
          )}
        </>
      )}
      <p role="status" className={stopped || mode === 'discard' ? undefined : 'muted'}>
        {mode === 'discard' && <strong>{`${t.confirmDiscard({ count: files.length })} `}</strong>}
        {stopped ||
          (mode === 'actions'
            ? called && !room.paused
              ? t.appliesAndTells({ effect, name: called.name })
              : t.applies({ effect })
            : mode === 'commit' && (whyNotCommit ?? t.commits({ effect })))}
      </p>
      {problem && <p className="error" role="alert">{problem}</p>}
      <div ref={buttonsRef} className="review-buttons" onClickCapture={ignoreUnsettled}>
        {mode === 'actions' && (
          <>
            <button className="primary approve" disabled={busy || stop !== null} onClick={onApply}>{t.apply}</button>
            <button className="secondary" data-opens="commit" disabled={busy} onClick={() => setCommitting(true)}>{t.openCommit}</button>
            <button className="plain danger" data-opens="discard" disabled={busy || !canDiscard} onClick={() => setDiscarding(token)}>
              {t.discardAll}
            </button>
          </>
        )}
        {mode === 'commit' && (
          <button
            className="primary approve"
            disabled={busy || stop !== null || whyNotCommit !== null || message.trim() === ''}
            onClick={() => head !== null && onCommit(message, head)}
          >
            {t.commit}
          </button>
        )}
        {mode === 'discard' && (
          <button className="secondary danger" disabled={busy || !canDiscard} onClick={onDiscardAll}>
            {t.discard({ count: files.length })}
          </button>
        )}
        {mode !== 'actions' && <button className="secondary" autoFocus={mode === 'discard'} onClick={goBack}>{t.back}</button>}
      </div>
    </footer>
  );
}

interface StopTextProps {
  stop: Stop;
  left: number;
  onRefresh: () => void;
  onShowFile: (path: string) => void;
}

function StopText({ stop, left, onRefresh, onShowFile }: StopTextProps) {
  const { actions, review } = useTexts();
  const t = review.foot;
  if (stop.kind === 'archived') return t.archived;
  if (stop.kind === 'turn') return stop.name === null ? t.turnOfSomeone : t.turn({ name: stop.name });
  if (stop.kind === 'news') {
    const { news } = stop;
    if (news.removed.length === left && news.added.length === 0) {
      return <>{`${t.gone} `}<button className="small" onClick={onRefresh}>{actions.close}</button></>;
    }
    const summary = describeNews(news);
    return summary ? (
      <>{`${t.modified} `}<button className="small" onClick={onRefresh}>{t.seeNew({ summary })}</button></>
    ) : (
      <>{`${t.repoChanged} `}<button className="small" onClick={onRefresh}>{t.refresh}</button></>
    );
  }
  const [first] = stop.paths;
  const path = <button className="text-link mono" onClick={() => onShowFile(first!)}>{first}</button>;
  return <Rich parts={t.conflicts.parts({ count: stop.paths.length, path })} />;
}
