import { useEffect, useRef, type FormEvent } from 'react';
import { mentionedIds, recipientsOf } from '../shared/recipients.ts';
import type { Texts } from '../shared/texts/index.ts';
import { MAX_MESSAGE_CHARS, type Room } from '../shared/types.ts';
import { describeQuiet } from './audience.ts';
import { useReplyDraft, writeReplyDraft } from './draft.ts';
import { addressed, closeReplied, closeUnanswered, discardReply, replyAndClose, useReply } from './replies.ts';
import { useNow } from './useNow.ts';
import { shown } from './useProblem.ts';
import { useTexts } from './useTexts.ts';
import type { OpenAsk } from './yourTurn.ts';

function whatHappens(t: Texts['inbox'], { paused, blind }: Room, name: string): string | null {
  if (paused) return t.paused({ name });
  if (!blind) return null;
  const answering = Object.values(blind).some((state) => state === 'pending' || state === 'thinking');
  return answering ? t.duringBlind({ name }) : t.closesBlind;
}

interface ReplyFormProps {
  room: Room;
  ask: OpenAsk;
  onShowMessage: () => void;
  onSolved: (how: 'answered' | 'closed') => void;
}

export function ReplyForm({ room, ask, onShowMessage, onSolved }: ReplyFormProps) {
  const texts = useTexts();
  const { inbox: t, composer, problems } = texts;
  const { seq, agentId, name } = ask;
  const draft = useReplyDraft(room.id, seq);
  const { busy, unconfirmed, sent, problem } = useReply(room.id, seq);
  const now = useNow();
  const formRef = useRef<HTMLFormElement>(null);
  const isHere = room.participants.some(({ id }) => id === agentId);
  const fieldId = `reply-${room.id}-${seq}`;
  const body = addressed(room.participants, agentId, draft);
  const note = whatHappens(t, room, name);
  const quiet = describeQuiet(room.participants, recipientsOf(room, body, false), mentionedIds(room.participants, body), now);

  const wasSentRef = useRef(sent);
  useEffect(() => {
    if (sent && !wasSentRef.current && document.activeElement === document.body) formRef.current?.querySelector('button')?.focus();
    wasSentRef.current = sent;
  }, [sent]);

  const solve = async (how: 'answered' | 'closed', work: () => Promise<boolean>) => {
    if (await work()) onSolved(how);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void solve('answered', () => (sent ? closeReplied(room.id, seq) : replyAndClose(room, ask, draft)));
  };
  const said = shown(texts, problem);

  return (
    <form ref={formRef} className="turn-body" onSubmit={submit}>
      {isHere && !sent && (
        <>
          <label htmlFor={fieldId}>{t.yourAnswer({ name })}</label>
          <textarea
            id={fieldId}
            className="reply"
            rows={2}
            maxLength={MAX_MESSAGE_CHARS - name.length - 3}
            value={draft}
            readOnly={busy || unconfirmed !== null}
            onChange={({ target }) => writeReplyDraft(room.id, seq, target.value)}
          />
          {note && <p className="muted">{note}</p>}
          {!note && quiet && <p className="muted">{quiet}</p>}
        </>
      )}
      {sent && <p role="status">{t.sentNotClosed}</p>}
      {unconfirmed && !busy && <p className="error" role="alert">{composer.unconfirmed}</p>}
      {said && <p className="error" role="alert">{sent || draft.trim() === '' ? said : problems.textKept({ problem: said })}</p>}
      <div className="turn-actions">
        {(isHere || sent) && (
          <button type="submit" className="primary approve" disabled={!sent && !unconfirmed && draft.trim() === ''} aria-disabled={busy} data-commits>
            {sent ? t.closeAsk : unconfirmed && !busy ? composer.resend : t.answerAndClose}
          </button>
        )}
        {unconfirmed && !busy && (
          <button type="button" className="secondary" onClick={() => discardReply(room.id, seq)}>{composer.discard}</button>
        )}
        <button type="button" className="plain" onClick={onShowMessage}>{t.seeMessage}</button>
        <span className="turn-gap" />
        {!sent && !unconfirmed && (
          <button type="button" className="plain" aria-disabled={busy} data-commits onClick={() => solve('closed', () => closeUnanswered(room.id, seq))}>{isHere ? t.doneWithoutAnswer : t.done}</button>
        )}
      </div>
    </form>
  );
}
