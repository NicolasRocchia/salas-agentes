import { Fragment, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { displayFormats } from '../shared/formats.ts';
import type { Room, RoomEvent, Via } from '../shared/types.ts';
import { AddAgentDialog } from './AddAgent.tsx';
import { attachmentUrl, closeAsks, restoreRoom, retryTurn } from './api.ts';
import type { OpenChanges } from './ChangeCard.tsx';
import { isSecondClick } from './clicks.ts';
import { Composer } from './Composer.tsx';
import { daysOf, describeDay } from './days.ts';
import { keepMesaDraft, keepRaiseDrafts, readMesaDraft, readMessageDraft, useUnsent } from './draft.ts';
import { findsFiles, isFindKey } from './findKey.ts';
import { focusFirst, ROOM_START } from './focus.ts';
import { FoldedComposer } from './FoldedComposer.tsx';
import { describeFold, foldsOf, type Fold } from './folds.ts';
import { MessageBody } from './MessageBody.tsx';
import { RaiseActions } from './RaiseActions.tsx';
import { mentionable, type Mentionable } from './mentions.ts';
import { hasNew, isLinked, lookedAt, viewsOf, waitingNote, type Seen, type View } from './metasala.ts';
import { MetasalaBox } from './MetasalaBox.tsx';
import { MetasalaDialog } from './MetasalaDialog.tsx';
import { describeNotice, describeReceipt, isAttached, lastOwnSeq, noticesOf, type Receipt } from './notices.ts';
import { isOverlayOpen, onUncover } from './overlays.ts';
import type { Prepared } from './prepared.ts';
import { describeProblem } from './problems.ts';
import { RoomHeader } from './RoomHeader.tsx';
import { RoomSearch, type Found } from './RoomSearch.tsx';
import { RoomTurn } from './RoomTurn.tsx';
import { StatusLine } from './StatusLine.tsx';
import { describeActivity } from './statusText.ts';
import { firstNewSeq, isForYou, lastShownSeq } from './unread.ts';
import { useAction } from './useAction.ts';
import { useNewAbove } from './useNewAbove.ts';
import { useMetasala } from './useMetasala.ts';
import { useToday } from './useNow.ts';
import type { SheetName } from './useSheet.ts';
import { useShownTurns } from './useShownTurns.ts';
import { useTexts } from './useTexts.ts';
import { isAskOpen, pendingKeys, yourTurnOf } from './yourTurn.ts';
import { YourTurnBar } from './YourTurnBar.tsx';

const END_MARGIN = 16;
// Lo que ocupan los botones que llevan al final y a lo nuevo, que flotan sobre la charla.
const JUMP_HEIGHT = 56;
// Una tanda abierta sigue abierta al volver a la sala, hasta cerrar la app.
const unfoldedByRoom = new Map<string, Set<number>>();

export interface ChatHandle {
  showMessage: (seq: number) => void;
  // Lleva a lo que espera a la persona al final de la charla.
  showTurn: () => void;
  askFor: (name: string, path: string) => void;
}

interface ChatProps {
  ref: Ref<ChatHandle>;
  room: Room;
  events: RoomEvent[] | undefined;
  // Con la revisión abierta, la charla queda en una columna angosta al lado.
  reviewing: boolean;
  sidebarButton: ReactNode;
  sheet: SheetName | null;
  onSheet: (name: SheetName) => void;
  greeting: string | null;
  onGreetingUsed: () => void;
  read: number | undefined;
  onRead: (roomId: string, seq: number) => void;
  covered: boolean;
  onShowPending: () => void;
  onReview: (fromRun: string | null, options: Parameters<OpenChanges>[0]) => void;
  // null mientras no se puede cambiar de sala.
  onGoTo: (() => void) | null;
}

export function Chat({ ref, room, events: allEvents, reviewing, sidebarButton, sheet, onSheet, greeting, onGreetingUsed, read, onRead, covered, onShowPending, onReview, onGoTo }: ChatProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { chat: t, agents, errors } = useTexts();
  const [prepared, setPrepared] = useState<Prepared[]>([]);
  const [addingAgent, setAddingAgent] = useState(false);
  const [mesaOpen, setMesaOpen] = useState(false);
  const linked = isLinked(room);
  const [view, setView] = useState<View>('room');
  if (!linked && view !== 'room') setView('room');
  const views = useMemo(
    () => (allEvents && linked ? viewsOf(allEvents, room.linkedSince ?? 0, room.raises.map(({ seq }) => seq)) : null),
    [allEvents, linked, room.linkedSince, room.raises],
  );
  const inMetasala = views !== null && view === 'metasala';
  const { status: link, setStatus: setLink } = useMetasala(room.id, linked);
  const events = views ? views[view] : allEvents;
  const [seen, setSeen] = useState<Seen>(() => ({ room: read ?? 0, metasala: read ?? 0 }));
  const { notices, receipts } = useMemo(() => noticesOf(events ?? [], t.notices), [events, t.notices]);
  const days = useMemo(() => daysOf(events ?? [], notices, receipts), [events, notices, receipts]);
  const today = useToday();
  const answeredUpTo = useMemo(() => lastOwnSeq(events ?? []), [events]);
  const newcomers = useMemo(
    () => new Set((events ?? []).filter((event) => isNewcomer(room, events!, event)).map(({ seq }) => seq)),
    [events, room.participants],
  );
  const folds = useMemo(
    () => foldsOf(events ?? [], notices, days, answeredUpTo, { receipts, pinned: newcomers }),
    [events, notices, receipts, days, answeredUpTo, newcomers],
  );
  // Lo que llega con la sala abierta entra con un movimiento corto. Lo que ya estaba, no.
  const [arrivedAfter, setArrivedAfter] = useState<number | null>(null);
  if (arrivedAfter === null && events) setArrivedAfter(events.at(-1)?.seq ?? 0);
  const [unfolded, setUnfolded] = useState(() => unfoldedByRoom.get(room.id) ?? new Set<number>());
  useEffect(() => {
    unfoldedByRoom.set(room.id, unfolded);
  }, [room.id, unfolded]);
  useEffect(() => keepRaiseDrafts(room.id, room.raises.map(({ seq }) => seq)), [room.id, room.raises]);
  useEffect(() => keepMesaDraft(room.id, room.linkedSince ?? 0), [room.id, room.linkedSince]);
  const [opened, setOpened] = useState<Record<number, boolean>>({});
  const unread = read !== undefined && room.lastMessageSeq > read;
  const [readAtVisit, setReadAtVisit] = useState(() => (unread ? read : null));
  const [atEnd, setAtEnd] = useState(true);
  const newFrom = useMemo(() => firstNewSeq(events ?? [], readAtVisit, answeredUpTo), [events, readAtVisit, answeredUpTo]);
  const { lineRef, newAbove } = useNewAbove(scrollRef, newFrom, covered);
  // Si la restauran desde otra ventana, el foco se queda donde está: lo que la persona escribe no puede terminar en el mensaje.
  const focusMessageRef = useRef(true);
  useEffect(() => {
    if (room.archived) focusMessageRef.current = false;
  }, [room.archived]);
  const visitRef = useRef({ read, unread });
  visitRef.current = { read, unread };

  useEffect(() => {
    const onFocus = () => setReadAtVisit(visitRef.current.unread ? visitRef.current.read! : null);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const update = () => setFocused(document.hasFocus());
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    return () => {
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
    };
  }, []);

  const searchRef = useRef<HTMLInputElement>(null);
  const beforeSearchRef = useRef<Element | null>(null);
  const [searching, setSearching] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const showFound = useCallback((next: Found | null) => {
    setFound(next);
    if (next) setOpened((before) => ({ ...before, [next.seq]: true }));
  }, []);
  // En un efecto y no al elegir el resultado: la tanda puede formarse después, si llega otro mensaje tuyo con la búsqueda abierta.
  const foundIn = found ? folds.get(found.seq)?.start : undefined;
  useLayoutEffect(() => {
    if (foundIn !== undefined) setUnfolded((before) => (before.has(foundIn) ? before : new Set(before).add(foundIn)));
  }, [foundIn]);
  const closeSearch = () => {
    const scroller = scrollRef.current;
    const end = scroller !== null && scroller.scrollTop > -END_MARGIN;
    if (end) scroller.scrollTo({ top: 0 });
    const folded = document.querySelector('.composer-folded')?.checkVisibility() === true;
    // Antes de dar el foco: el campo plegado recién vuelve a la vista cuando se va la búsqueda.
    flushSync(() => {
      setAtEnd(end);
      setSearching(false);
      setFound(null);
    });
    if (folded) return focusFirst(['.composer textarea']);
    const before = beforeSearchRef.current;
    const back = before instanceof HTMLElement && before.isConnected && before !== document.body ? before : scroller;
    back?.focus({ preventScroll: true });
  };
  const openSearch = () => {
    document.querySelector<HTMLElement>(':popover-open')?.hidePopover();
    if (searchRef.current) searchRef.current.select();
    else {
      beforeSearchRef.current = document.activeElement;
      setSearching(true);
    }
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isFindKey(event) || covered || findsFiles()) return;
      event.preventDefault();
      openSearch();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [covered]);

  const [target, setTarget] = useState<{ seq: number } | null>(null);
  const loaded = events !== undefined;
  const goToRef = useRef<number | null>(null);
  const goTo = (seq: number) => {
    goToRef.current = seq;
    setTarget({ seq });
  };
  const showAsked = (seq: number) => {
    setOpened((before) => ({ ...before, [seq]: true }));
    goTo(seq);
  };
  const isAway = (seq: number) => {
    const fold = folds.get(seq);
    return fold !== undefined && !unfolded.has(fold.start);
  };
  const unfold = ({ start, first }: Fold) => {
    setUnfolded((before) => new Set(before).add(start));
    goTo(first);
  };
  useEffect(() => {
    // Un cuadro después: un mensaje largo que se despliega suma «Ver menos», y los de una tanda recién abierta se achican.
    const waiting = requestAnimationFrame(() => {
      const scroller = scrollRef.current;
      const message = goToRef.current && scroller?.querySelector<HTMLElement>(`[data-seq="${goToRef.current}"]`);
      if (!message) return;
      goToRef.current = null;
      const frame = scroller!.getBoundingClientRect();
      const toTop = message.getBoundingClientRect().top - frame.top - JUMP_HEIGHT;
      const ask = message.querySelector('.message-ask');
      const toAsk = ask ? ask.getBoundingClientRect().bottom - frame.bottom + JUMP_HEIGHT : toTop;
      scroller!.scrollTop = Math.min(-1, scroller!.scrollTop + Math.max(toTop, toAsk));
      message.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(waiting);
  }, [target, loaded]);
  const toView = (next: View) => {
    if (view !== next) show(next);
  };
  // Lo que llega de afuera de la charla es de la sala: con la mesa abierta caería en el campo que leen las otras salas.
  const askFor = (name: string, path: string) => {
    toView('room');
    setPrepared((before) => [...before, { name, path }]);
  };
  useImperativeHandle(
    ref,
    () => ({
      showMessage: (seq) => {
        toView(linked && room.raises.some((raise) => raise.seq === seq) ? 'metasala' : 'room');
        showAsked(seq);
      },
      showTurn: () => {
        toView('room');
        requestAnimationFrame(() => {
          scrollRef.current?.scrollTo({ top: 0 });
          scrollRef.current?.querySelector<HTMLElement>('.turn-card')?.focus({ preventScroll: true });
        });
      },
      askFor,
    }),
    [view, linked, room.raises],
  );

  const shownUpTo = useMemo(() => lastShownSeq(events), [events]);
  const markReadRef = useRef(() => {});
  markReadRef.current = () => {
    const scroller = scrollRef.current;
    // Al cambiar de sala, el foco entra en la nueva antes de que esta deje de escucharlo.
    if (!scroller) return;
    const isLastShown = (atEnd && !isHiddenByTurns(scroller)) || isEndShown(scroller, shownUpTo);
    const inView = focused && isLastShown && !covered && !searching && !isOverlayOpen();
    if (!inView || shownUpTo === null) return;
    const looked = lookedAt(views, view, seen, shownUpTo);
    if (looked.seen !== seen) setSeen(looked.seen);
    if (looked.read !== null) onRead(room.id, looked.read);
  };
  useEffect(() => markReadRef.current(), [focused, atEnd, covered, searching, room.id, shownUpTo, view]);
  useEffect(() => {
    const scroller = scrollRef.current!;
    const look = () => markReadRef.current();
    const observer = new ResizeObserver(look);
    for (const box of [scroller, scroller.firstElementChild!]) observer.observe(box);
    scroller.addEventListener('scroll', look);
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', look);
    };
  }, []);
  const show = (next: View) => {
    setView(next);
    setArrivedAfter(null);
    setAtEnd(true);
    scrollRef.current?.scrollTo({ top: 0 });
  };
  useEffect(() => onUncover(() => markReadRef.current()), []);
  const mentioned = JSON.stringify(room.participants.map(({ name, adapter, color }) => ({ name, adapter, color })));
  const people = useMemo(() => mentionable(JSON.parse(mentioned)), [mentioned]);
  const { images } = useUnsent(room.id);
  const hasDraft = (each: View) =>
    each === 'room' ? images.length > 0 || readMessageDraft(room.id).trim() !== '' : readMesaDraft(room.id, room.linkedSince ?? 0).trim() !== '';
  const turnVersion = `${pendingKeys(yourTurnOf(room)).join()} ${view} ${reviewing} ${events?.length} ${unfolded.size}`;
  const shownTurns = useShownTurns(scrollRef, turnVersion);
  const below = [unread && t.newMessages, describeActivity(room)].filter(Boolean).join('. ');
  const goToNew = () => {
    const scroller = scrollRef.current!;
    const toTop = lineRef.current!.getBoundingClientRect().top - scroller.getBoundingClientRect().top - END_MARGIN;
    scroller.scrollTop = Math.min(-1, scroller.scrollTop + toTop);
    scroller.focus({ preventScroll: true });
  };

  return (
    <>
      <RoomHeader
        room={room}
        compact={reviewing}
        sidebarButton={sidebarButton}
        sheet={sheet}
        onSheet={onSheet}
        onMesa={() => setMesaOpen(true)}
        onSearch={openSearch}
        onGoTo={onGoTo}
      />
      {mesaOpen && (
        <MetasalaDialog
          room={room}
          status={link}
          onClose={() => setMesaOpen(false)}
          onEntered={() => {
            setMesaOpen(false);
            show('metasala');
          }}
          onLeft={() => {
            setMesaOpen(false);
            show('room');
          }}
          onStatus={setLink}
        />
      )}
      {searching && (
        <RoomSearch
          scrollRef={scrollRef}
          inputRef={searchRef}
          events={events}
          people={people}
          found={found}
          onFound={showFound}
          onClose={closeSearch}
        />
      )}
      {views && (
        <div className="tabs chat-tabs">
          <div className="tab-list" role="tablist" aria-label={t.views}>
            {(['room', 'metasala'] as const).map((each) => (
              <button key={each} role="tab" aria-selected={view === each} aria-controls="chat-messages" onClick={() => show(each)}>
                {t.tabs[each]}
                {each !== view && hasNew(views[each], seen[each]) && <span className="tab-count"> · {t.tabNew}</span>}
                {each !== view && hasDraft(each) && <span className="tab-count"> · {t.tabDraft}</span>}
                {each === 'metasala' && view !== 'metasala' && room.raises.length > 0 && <span className="tab-count"> · {t.tabRaises({ count: room.raises.length })}</span>}
              </button>
            ))}
          </div>
          {inMetasala && link?.role === 'host' && !reviewing && (
            <button className="small" aria-haspopup="dialog" onClick={() => setMesaOpen(true)}>{t.invite}</button>
          )}
        </div>
      )}
      {inMetasala && link?.problem?.message && <div className="offline" role="status">{t.mesaOffline} {describeProblem(errors, link.problem)}</div>}
      {!room.archived && room.participants.every(({ adapter }) => adapter === 'human') && (
        <section className="no-agents" aria-labelledby="no-agents-title">
          <h2 id="no-agents-title">{t.noAgents}</h2>
          <p className="muted">{t.noAgentsHelp}</p>
          <button className="primary" autoFocus onClick={() => setAddingAgent(true)}>{agents.add}</button>
        </section>
      )}
      {addingAgent && <AddAgentDialog room={room} onClose={() => setAddingAgent(false)} />}
      {newAbove && !searching && <button className="small jump-new up" onClick={goToNew}>↑ {t.toNew}</button>}
      <div
        id="chat-messages"
        className="messages"
        ref={scrollRef}
        role="log"
        aria-label={t.messages}
        tabIndex={0}
        onScroll={({ currentTarget }) => setAtEnd(currentTarget.scrollTop > -END_MARGIN)}
      >
        <div className="message-list">
          {inMetasala && events?.length === 0 && <p className="notice"><span>{link?.role === 'host' ? t.mesaEmptyHost : t.mesaEmpty}</span></p>}
          {events?.map((event) => {
            const fold = folds.get(event.seq);
            const away = fold !== undefined && !unfolded.has(fold.start);
            const receipt = receipts.get(event.seq);
            return (
              <Fragment key={event.seq}>
                {days.has(event.seq) && <div className="notice day-line"><span>{describeDay(days.get(event.seq)!, today)}</span></div>}
                {event.seq === newFrom && <div className="notice new-line" ref={lineRef}><span>{t.newSince}</span></div>}
                {away && fold.start === event.seq && (
                  <div className="fold-line">
                    <button type="button" onClick={() => unfold(fold)}>
                      {describeFold(fold)} · <span>{t.fold.open}</span>
                    </button>
                  </div>
                )}
                <EventItem
                  event={event}
                  notice={inMetasala && event.raise ? waitingNote(event) : notices.get(event.seq)}
                  color={room.colors[event.author]}
                  people={people}
                  away={away}
                  foldable={event.seq < answeredUpTo && !away}
                  open={opened[event.seq]}
                  onOpen={(open) => setOpened((before) => ({ ...before, [event.seq]: open }))}
                  agentName={room.participants.find(({ id }) => id === event.turn?.agentId)?.name}
                  receipt={receipt}
                  attached={receipt !== undefined && isAttached(receipt, isAway)}
                  fresh={arrivedAfter !== null && event.seq > arrivedAfter && event.seq >= answeredUpTo}
                  onRetry={canRetry(room, events, event) ? () => retryTurn(room.id, event.turn!.id) : null}
                  onAddress={
                    newcomers.has(event.seq) && !room.archived
                      ? () => setPrepared((before) => [...before, { mention: t.giveFloorText({ name: event.authorName }) }])
                      : null
                  }
                  forYou={isForYou(event, answeredUpTo)}
                  found={event.seq === found?.seq}
                  askOpen={event.ask !== null && isAskOpen(room, event.seq)}
                  target={event.seq === target?.seq}
                  inMetasala={inMetasala}
                  onAnswer={room.archived ? null : () => setPrepared((before) => [...before, { mention: `@${event.authorName},` }])}
                  openRaise={event.type === 'raise_request' && room.raises.some(({ seq }) => seq === event.seq) ? room.id : null}
                />
              </Fragment>
            );
          })}
          {events && !inMetasala && !room.archived && (
            <>
              <StatusLine room={room} />
              <RoomTurn room={room} reviewing={reviewing} covered={covered} onReview={onReview} onAsk={askFor} />
            </>
          )}
        </div>
      </div>
      {below && !atEnd && (
        <button
          className="small jump-new"
          onClick={() => {
            scrollRef.current?.scrollTo({ top: 0 });
            scrollRef.current?.focus();
          }}
        >
          ↓ {below}
        </button>
      )}
      <YourTurnBar room={room} reviewing={reviewing} shown={shownTurns} onOpen={onShowPending} />
      {searching && <FoldedComposer hasDraft={hasDraft(view)} images={inMetasala ? 0 : images.length} onOpen={closeSearch} />}
      {inMetasala ? (
        <MetasalaBox key={room.linkedSince} room={room} onSend={() => scrollRef.current?.scrollTo({ top: 0 })} />
      ) : room.archived ? (
        <Archived roomId={room.id} takeFocus={(takes) => (focusMessageRef.current = takes)} />
      ) : (
        <Composer
          room={room}
          compact={reviewing}
          takesFocus={focusMessageRef.current}
          prepared={prepared}
          onPreparedUsed={(used) => setPrepared((before) => before.filter((item) => !used.includes(item)))}
          greeting={greeting}
          onGreetingUsed={onGreetingUsed}
          onSend={() => scrollRef.current?.scrollTo({ top: 0 })}
        />
      )}
    </>
  );
}

function Archived({ roomId, takeFocus }: { roomId: string; takeFocus: (takes: boolean) => void }) {
  const { chat: t, rooms } = useTexts();
  const { busy, problem, run } = useAction();
  const restore = () =>
    run(async () => {
      takeFocus(true);
      try {
        await restoreRoom(roomId);
      } catch (error) {
        takeFocus(false);
        throw error;
      }
    });
  return (
    <div className="archived">
      <p>{t.archived}</p>
      <button className="primary" disabled={busy} onClick={restore}>{rooms.restore}</button>
      {problem && <p className="error" role="alert">{problem}</p>}
    </div>
  );
}

// Entró y todavía no habló: nadie lo convocó, así que está esperando que la persona lo llame.
function isNewcomer({ participants }: Room, events: RoomEvent[], { type, seq, author }: RoomEvent): boolean {
  return (
    type === 'join' &&
    participants.some(({ id, adapter, convenes }) => id === author && adapter !== 'human' && !convenes) &&
    events.some((event) => event.type === 'message' && event.author === 'human') &&
    !events.some((event) => event.seq > seq && event.author === author)
  );
}

function canRetry(
  { status, participants, queue, blind: round }: Room,
  events: RoomEvent[],
  { type, seq, turn, blind }: RoomEvent,
): boolean {
  if (type !== 'error' || !turn || status === 'stopped' || status === 'limit' || queue.includes(turn.agentId)) return false;
  if (blind && round?.[turn.agentId] !== 'failed') return false;
  const muted = participants.find(({ id }) => id === turn.agentId)?.muted;
  const superseded = events.some(
    (event) => event.seq > seq && event.type === 'turn_start' && event.turn?.agentId === turn.agentId,
  );
  return !muted && !superseded;
}

function TurnError({ text, onRetry }: { text: string; onRetry: (() => Promise<unknown>) | null }) {
  const { busy, problem, run } = useAction();
  const t = useTexts().chat;
  return (
    <div className="turn-error">
      <span>{text}</span>
      {onRetry && (
        <button className="small" disabled={busy} onClick={() => run(onRetry)}>{t.retryTurn}</button>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </div>
  );
}

function ViaMark({ via }: { via: Via | null }) {
  const marks: Partial<Record<Via, { label: string; help: string }>> = useTexts().chat.via;
  const mark = via && marks[via];
  if (!mark) return null;
  return (
    <span className="via-mark" title={mark.help}>
      {mark.label}
    </span>
  );
}

const Files = ({ files }: { files: string[] }) => <ul className="mono">{files.map((file) => <li key={file}>{file}</li>)}</ul>;

function ReceiptLine({ receipt, name, attached, hidden }: { receipt: Receipt; name: string; attached: boolean; hidden: boolean }) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const { read, changed, commit, run } = receipt;
  const t = useTexts().chat.receipt;
  const who = attached ? t.thisTurn : t.thisTurnOf({ name });
  const parts = describeReceipt(receipt);
  return (
    <div className={attached ? 'receipt attached' : 'receipt'} hidden={hidden}>
      <button
        type="button"
        className="receipt-line"
        aria-expanded={open}
        aria-controls={open ? detailId : undefined}
        aria-label={t.label({ count: parts.length, who, done: parts })}
        title={open ? t.hide : t.show}
        onClick={() => setOpen(!open)}
      >
        <svg aria-hidden="true" width="8" height="10" viewBox="0 0 8 10" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="m2 1.5 3.5 3.5L2 8.5" />
        </svg>
        <span className="receipt-who">{who}</span>
        <span className="receipt-parts">{parts.map((part) => <span key={part}>{part}</span>)}</span>
      </button>
      {open && (
        <dl id={detailId} className="receipt-detail">
          {read.length > 0 && <div><dt>{t.readFiles}</dt><dd><Files files={read} /></dd></div>}
          {changed.length > 0 && <div><dt>{t.changedFiles}</dt><dd><Files files={changed} /></dd></div>}
          {commit !== null && <div className="wide"><dt>{t.commitMessage}</dt><dd className="mono">{commit}</dd></div>}
          {run !== null && <div className="wide"><dt>{t.runRequest}</dt><dd>{run}</dd></div>}
        </dl>
      )}
    </div>
  );
}

interface EventItemProps {
  event: RoomEvent;
  notice: string | null | undefined;
  color: string | null | undefined;
  people: Mentionable;
  away: boolean;
  foldable: boolean;
  open: boolean | undefined;
  onOpen: (open: boolean) => void;
  forYou: boolean;
  found: boolean;
  askOpen: boolean;
  target: boolean;
  agentName: string | undefined;
  receipt: Receipt | undefined;
  attached: boolean;
  fresh: boolean;
  onRetry: (() => Promise<unknown>) | null;
  onAddress: (() => void) | null;
  onAnswer: (() => void) | null;
  inMetasala: boolean;
  openRaise: string | null;
}

function EventItem({ event, notice, color, people, away, foldable, open, onOpen, forYou, found, askOpen, target, agentName, receipt, attached, fresh, onRetry, onAddress, onAnswer, inMetasala, openRaise }: EventItemProps) {
  const sentAt = new Date(event.createdAt);
  const { chat: t, yourTurn } = useTexts();
  const dotColor = color ? { ['--agent' as string]: color } : undefined;
  if (event.type === 'raise_request') {
    return (
      <article className={`message${openRaise ? ' for-you' : ''}`} style={dotColor} data-seq={event.seq} data-turn={openRaise ? event.seq : undefined} tabIndex={target ? -1 : undefined} hidden={away}>
        <div className="message-author">
          <span style={{ color: color ?? undefined }}>{event.authorName}</span>
          <time className="muted" dateTime={event.createdAt} title={displayFormats().dateTime(sentAt)}>
            {displayFormats().time(sentAt)}
          </time>
          <span className={openRaise ? undefined : 'muted'}>{t.marks.raise}</span>
        </div>
        <div className="raise-request">
          <MessageBody text={event.body ?? ''} people={people} foldable={foldable} open={open} onOpen={onOpen} />
          {openRaise && <RaiseActions roomId={openRaise} seq={event.seq} name={event.authorName} text={event.body ?? ''} />}
        </div>
      </article>
    );
  }
  if (event.type !== 'message') {
    const text = notice === undefined ? describeNotice(event) : notice;
    if (event.type === 'error') return <TurnError text={text ?? ''} onRetry={onRetry} />;
    if (!text && !receipt) return null;
    return (
      <>
        {receipt && <ReceiptLine receipt={receipt} name={receipt.name ?? agentName ?? yourTurn.someAgent} attached={attached} hidden={away} />}
        {text && (
          <div className="notice" data-seq={event.seq} tabIndex={target ? -1 : undefined} hidden={away}>
            <span>{text}</span>
            <ViaMark via={event.via} />
            {onAddress && <button className="small" onClick={onAddress}>{t.giveFloor}</button>}
          </div>
        )}
      </>
    );
  }
  return (
    <article
      className={`message${event.author === 'human' ? ' own' : forYou ? ' for-you' : ''}${found || (target && askOpen) ? ' found' : ''}${fresh ? ' fresh' : ''}`}
      style={dotColor}
      data-seq={event.seq}
      tabIndex={target ? -1 : undefined}
      hidden={away}
    >
      <div className="message-author">
        <span style={{ color: color ?? undefined }}>{event.metasala?.voice ?? event.authorName}</span>
        <time className="muted" dateTime={event.createdAt} title={displayFormats().dateTime(sentAt)}>
          {displayFormats().time(sentAt)}
        </time>
        {event.metasala && inMetasala && event.metasala.own && <span className="muted">{t.marks.own}</span>}
        {event.metasala && !inMetasala && <span className="muted">{event.metasala.own ? t.marks.ownAtMesa : t.marks.atMesa}</span>}
        {event.direct && <span className="muted" title={t.marks.directHelp}>{t.marks.direct}</span>}
        {event.blind && <span className="muted">{t.marks.blind}</span>}
        {event.unsent && (
          <span className="muted" title={t.marks.unsentHelp({ name: event.authorName })}>
            {t.marks.unsent}
          </span>
        )}
        {forYou && <span>{t.marks.forYou}</span>}
      </div>
      <div>
        {event.body?.trim() && (
          <MessageBody text={event.body} people={people} foldable={foldable} open={open} onOpen={onOpen} />
        )}
        {event.attachments.length > 0 && (
          <div className="message-images">
            {event.attachments.map(({ id }) => <AttachedImage key={id} url={attachmentUrl(event.roomId, id)} />)}
          </div>
        )}
        {event.ask !== null && (
          <div className={askOpen ? 'message-ask' : 'message-ask closed'} data-turn={askOpen ? event.seq : undefined}>
            <p><strong>{t.ask}</strong> <bdi>{event.ask}</bdi>{!askOpen && <span className="ask-state"> · {t.askClosed}</span>}</p>
            {askOpen && onAnswer && <AskActions roomId={event.roomId} seq={event.seq} name={event.authorName} onAnswer={onAnswer} />}
          </div>
        )}
      </div>
    </article>
  );
}

function isEndShown(scroller: HTMLElement, seq: number | null): boolean {
  const message = scroller.querySelector(`[data-seq="${seq}"]`)?.getBoundingClientRect();
  const frame = scroller.getBoundingClientRect();
  return message !== undefined && message.height > 0 && message.bottom > frame.top && message.bottom <= frame.bottom;
}

// Las tarjetas van al final: si no dejan ver nada de lo que está arriba, el último mensaje tampoco se vio.
function isHiddenByTurns(scroller: HTMLElement): boolean {
  const cards = scroller.querySelector('.turn-cards')?.getBoundingClientRect();
  return cards !== undefined && cards.height > 0 && cards.top <= scroller.getBoundingClientRect().top + 48;
}

function AskActions({ roomId, seq, name, onAnswer }: { roomId: string; seq: number; name: string; onAnswer: () => void }) {
  const { inbox: t } = useTexts();
  const { busy, problem, run } = useAction();
  const actionsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const actions = actionsRef.current!;
    return () => {
      if (actions.contains(document.activeElement)) queueMicrotask(() => document.activeElement === document.body && focusFirst([ROOM_START]));
    };
  }, []);
  return (
    <div ref={actionsRef} className="turn-actions">
      <button className="small" aria-label={t.answerTo({ name })} onClick={onAnswer}>{t.answer}</button>
      <button className="small" aria-label={t.doneOf({ name })} aria-disabled={busy} onClick={(event) => !busy && !isSecondClick(event) && run(() => closeAsks(roomId, [seq]))}>{t.done}</button>
      {problem && <p className="error" role="alert">{problem}</p>}
    </div>
  );
}

function AttachedImage({ url }: { url: string }) {
  const [large, setLarge] = useState(false);
  const t = useTexts().chat.image;
  return (
    <button
      type="button"
      className={large ? 'attached-image large' : 'attached-image'}
      aria-pressed={large}
      title={large ? t.shrink : t.enlarge}
      onClick={() => setLarge(!large)}
    >
      <img src={url} alt={t.alt} loading="lazy" />
    </button>
  );
}
