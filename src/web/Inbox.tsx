import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { Texts } from '../shared/texts/index.ts';
import type { Room } from '../shared/types.ts';
import { ChangeCard, type OpenChanges } from './ChangeCard.tsx';
import { readReplyDrafts, useStoredReplies } from './draft.ts';
import { focusFirst } from './focus.ts';
import { Glyph } from './Glyph.tsx';
import { arrange, inboxItems, nextPicked, type InboxItem } from './inbox.ts';
import { RaiseActions } from './RaiseActions.tsx';
import { UnsentReply } from './UnsentReply.tsx';
import { ReplyForm } from './ReplyForm.tsx';
import { RunRequest } from './RunRequest.tsx';
import { TurnCard } from './TurnCard.tsx';
import { useCommitGuard } from './useCommitGuard.tsx';
import { useNow } from './useNow.ts';
import { useTexts } from './useTexts.ts';
import { describeFiles } from './yourTurn.ts';

export interface InboxHandle {
  next: () => void;
}

interface InboxProps {
  ref?: Ref<InboxHandle>;
  rooms: Room[];
  // La clave de lo que se abre primero, o el id de la sala que lo tiene.
  start: string | null;
  inert: boolean;
  sidebarButton: ReactNode;
  onClose: () => void;
  onSeeChat: (item: InboxItem) => void;
  onReview: (item: InboxItem, options: Parameters<OpenChanges>[0]) => void;
  onAsk: (roomId: string, name: string, path: string) => void;
}

type Solved = { how: keyof Texts['inbox']['solved']; name: string };

function titleOf({ inbox, yourTurn }: Texts, item: InboxItem): string {
  if (item.kind === 'run') return yourTurn.run({ name: item.run.requesterName });
  if (item.kind === 'files') return describeFiles(item.pending);
  const { name, text } = item.ask;
  return item.kind === 'ask' ? inbox.ask({ name, text }) : inbox.raiseOf({ name });
}

function describeSolved({ solved }: Texts['inbox'], { how, name }: Solved): string {
  const said = solved[how];
  return typeof said === 'string' ? said : said({ name });
}

const firstOf = (items: InboxItem[], start: string | null): string | null =>
  (items.find(({ key }) => key === start) ?? items.find(({ room }) => start?.split('/')[0] === room.id) ?? items[0])?.key ?? null;

const nameOf = (item: InboxItem): string => (item.kind === 'run' ? item.run.requesterName : item.kind === 'files' ? '' : item.ask.name);

export function Inbox({ ref, rooms, start, inert, sidebarButton, onClose, onSeeChat, onReview, onAsk }: InboxProps) {
  const texts = useTexts();
  const t = texts.inbox;
  const orderRef = useRef<string[]>([]);
  const items = arrange(orderRef.current, inboxItems(rooms, useNow()));
  const keys = items.map(({ key }) => key);
  const [picked, setPicked] = useState(() => firstOf(items, start));
  const open = nextPicked(orderRef.current, keys, picked);
  if (open !== picked) setPicked(open);
  const [solved, setSolved] = useState<Solved | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { guard, ignored } = useCommitGuard(listRef, '');

  useLayoutEffect(() => {
    orderRef.current = keys;
  }, [keys.join()]);

  useEffect(() => focusFirst([cardRef.current, titleRef.current]), []);
  // Se mira antes de que React quite la tarjeta: después, el foco ya se perdió.
  const hadFocus = listRef.current?.contains(document.activeElement) === true;
  useLayoutEffect(() => {
    if (hadFocus && !listRef.current!.contains(document.activeElement)) focusFirst([cardRef.current, titleRef.current]);
  }, [open]);

  useImperativeHandle(ref, () => ({
    next: () => {
      if (keys.length === 0) return;
      setPicked(keys[(keys.indexOf(open!) + 1) % keys.length]!);
      cardRef.current?.focus();
    },
  }));

  useStoredReplies(rooms.map(({ id }) => id));
  const lost = rooms.flatMap(({ id, name, participants, asks }) =>
    Object.entries(readReplyDrafts(id))
      .filter(([seq, text]) => text.trim() !== '' && !asks.some((ask) => ask.seq === Number(seq)))
      .map(([seq, text]) => ({ room: { id, name, participants }, seq: Number(seq), text })),
  );

  const body = (item: InboxItem) => {
    const { room } = item;
    const onSolved = (how: Solved['how']) => setSolved({ how, name: nameOf(item) });
    if (item.kind === 'run') return <RunRequest room={room} run={item.run} onReview={() => onReview(item, { commit: false })} onSolved={onSolved} />;
    if (item.kind === 'ask') return <ReplyForm room={room} ask={item.ask} onShowMessage={() => onSeeChat(item)} onSolved={onSolved} />;
    if (item.kind === 'files') {
      return <ChangeCard room={room} onReview={(options) => onReview(item, options)} onAsk={(name, path) => onAsk(room.id, name, path)} onSolved={onSolved} />;
    }
    const { seq, name, text } = item.ask;
    return (
      <div className="turn-body">
        <blockquote className="raise-text"><bdi>{text}</bdi></blockquote>
        <RaiseActions roomId={room.id} seq={seq} name={name} text={text} onSolved={onSolved} />
      </div>
    );
  };

  return (
    <section className="inbox-view" aria-labelledby="inbox-title" inert={inert}>
      <header className="inbox-head">
        {sidebarButton}
        <h1 id="inbox-title" ref={titleRef} tabIndex={-1}>{t.title}</h1>
        {items.length > 0 && (
          <p className="muted">{t.count({ count: items.length })} {t.inRooms({ count: new Set(items.map(({ room }) => room.id)).size })}</p>
        )}
        <button className="plain" onClick={onClose}>{t.backToRoom}</button>
      </header>
      <div className="inbox-scroll">
        <p className="inbox-said" role="status">{ignored?.isConnected ? t.ignored : solved && describeSolved(t, solved)}</p>
        <div ref={listRef} className="inbox-list" onClickCapture={guard}>
          {items.map((item) =>
            item.key === open ? (
              <TurnCard
                key={item.key}
                ref={cardRef}
                title={titleOf(texts, item)}
                about={
                  <span className="turn-about">
                    <span>{item.room.name}</span>
                    <button className="plain" aria-label={t.seeChatOf({ room: item.room.name })} onClick={() => onSeeChat(item)}>{t.seeChat}</button>
                  </span>
                }
              >
                {body(item)}
              </TurnCard>
            ) : (
              <button key={item.key} className="inbox-row" onClick={() => setPicked(item.key)}>
                <Glyph kind="turn" />
                <span className="inbox-row-title">{titleOf(texts, item)}</span>
                <span className="muted">{item.room.name}</span>
              </button>
            ),
          )}
        </div>
        {items.length === 0 && <p className="muted">{t.empty}</p>}
        {lost.map(({ room, seq, text }) => <UnsentReply key={`${room.id}/${seq}`} room={room} seq={seq} text={text} />)}
      </div>
    </section>
  );
}
