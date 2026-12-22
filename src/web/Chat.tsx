import { Fragment, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import type { Room, RoomEvent, Via } from '../shared/types.ts';
import { AddAgentDialog } from './AddAgent.tsx';
import { attachmentUrl, retryTurn } from './api.ts';
import { Composer } from './Composer.tsx';
import { dateTimeFormat, daysOf, describeDay, timeFormat } from './days.ts';
import { keepMesaDraft, keepRaiseDrafts, readMesaDraft, readMessageDraft } from './draft.ts';
import { describeFold, foldsOf, type Fold } from './folds.ts';
import { MessageBody } from './MessageBody.tsx';
import { RaiseActions } from './RaiseActions.tsx';
import { mentionable, type Mentionable } from './mentions.ts';
import { hasNew, isLinked, readUpTo, viewsOf, waitingNote, type Seen, type View } from './metasala.ts';
import { MetasalaBox } from './MetasalaBox.tsx';
import { MetasalaDialog } from './MetasalaDialog.tsx';
import { describeNotice, describeReceipt, isAttached, lastOwnSeq, noticesOf, type Receipt } from './notices.ts';
import { isOverlayOpen, onUncover } from './overlays.ts';
import type { Prepared } from './prepared.ts';
import { RoomHeader } from './RoomHeader.tsx';
import { RoomSearch, type Found } from './RoomSearch.tsx';
import { StatusLine } from './StatusLine.tsx';
import { describeActivity } from './statusText.ts';
import { firstNewSeq, isForYou, lastShownSeq } from './unread.ts';
import { useAction } from './useAction.ts';
import { useNewAbove } from './useNewAbove.ts';
import { useMetasala } from './useMetasala.ts';
import { useToday } from './useNow.ts';
import { isAskOpen } from './yourTurn.ts';
import { YourTurnBar } from './YourTurnBar.tsx';

const END_MARGIN = 16;
// Lo que ocupan los botones que llevan al final y a lo nuevo, que flotan sobre la charla.
const JUMP_HEIGHT = 56;
// Una tanda abierta sigue abierta al volver a la sala, hasta cerrar la app.
const unfoldedByRoom = new Map<string, Set<number>>();

export interface ChatHandle {
  showMessage: (seq: number) => void;
  answer: (name: string) => void;
  askFor: (name: string, path: string) => void;
}

interface ChatProps {
  ref: Ref<ChatHandle>;
  room: Room;
  events: RoomEvent[] | undefined;
  // Con la revisión abierta, la charla queda en una columna angosta al lado.
  reviewing: boolean;
  pendingShown: boolean;
  sidebarButton: ReactNode;
  panelButton: ReactNode;
  greeting: string | null;
  onGreetingUsed: () => void;
  read: number | undefined;
  onRead: (roomId: string, seq: number) => void;
  covered: boolean;
  onShowPending: () => void;
  // null mientras no se puede cambiar de sala.
  onGoTo: (() => void) | null;
}

const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

export function Chat({ ref, room, events: allEvents, reviewing, pendingShown, sidebarButton, panelButton, greeting, onGreetingUsed, read, onRead, covered, onShowPending, onGoTo }: ChatProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [prepared, setPrepared] = useState<Prepared[]>([]);
  const [addingAgent, setAddingAgent] = useState(false);
  const [mesaOpen, setMesaOpen] = useState(false);
  const linked = isLinked(room);
  const [view, setView] = useState<View>('room');
  if (!linked && view !== 'room') setView('room');
  const views = useMemo(() => (allEvents && linked ? viewsOf(allEvents, room.linkedSince ?? 0) : null), [allEvents, linked, room.linkedSince]);
  const inMetasala = views !== null && view === 'metasala';
  const { status: link, setStatus: setLink } = useMetasala(room.id, linked);
  const events = views ? views[view] : allEvents;
  const [seen, setSeen] = useState<Seen>(() => ({ room: read ?? 0, metasala: read ?? 0 }));
  const { notices, receipts } = useMemo(() => noticesOf(events ?? []), [events]);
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
  useEffect(() => keepMesaDraft(room.id, room.linkedSince), [room.id, room.linkedSince]);
  const [opened, setOpened] = useState<Record<number, boolean>>({});
  const unread = read !== undefined && room.lastMessageSeq > read;
  const [readAtVisit, setReadAtVisit] = useState(() => (unread ? read : null));
  const [atEnd, setAtEnd] = useState(true);
  const newFrom = useMemo(() => firstNewSeq(events ?? [], readAtVisit, answeredUpTo), [events, readAtVisit, answeredUpTo]);
  const { lineRef, newAbove } = useNewAbove(scrollRef, newFrom, covered);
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
    setAtEnd(end);
    setSearching(false);
    setFound(null);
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
      if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'f') return;
      if (covered || document.querySelector('dialog[open]')) return;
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
  // Lo que llega de afuera de la charla es de la sala: con la mesa abierta caería en el campo que leen las otras salas.
  const toRoom = () => {
    if (view !== 'room') show('room');
  };
  useImperativeHandle(
    ref,
    () => ({
      showMessage: (seq) => {
        toRoom();
        showAsked(seq);
      },
      answer: (name) => {
        toRoom();
        setPrepared((before) => [...before, { mention: `@${name},` }]);
      },
      askFor: (name, path) => {
        toRoom();
        setPrepared((before) => [...before, { name, path }]);
      },
    }),
    [view],
  );

  const shownUpTo = useMemo(() => lastShownSeq(events), [events]);
  const markReadRef = useRef(() => {});
  markReadRef.current = () => {
    const inView = focused && atEnd && !covered && !searching && !isOverlayOpen();
    if (!inView || shownUpTo === null) return;
    if (!views) return onRead(room.id, shownUpTo);
    const now = seen[view] >= shownUpTo ? seen : { ...seen, [view]: shownUpTo };
    if (now !== seen) setSeen(now);
    const upTo = readUpTo(views, now);
    if (upTo !== null) onRead(room.id, upTo);
  };
  useEffect(() => markReadRef.current(), [focused, atEnd, covered, searching, room.id, shownUpTo, view]);
  const show = (next: View) => {
    setView(next);
    setArrivedAfter(null);
    setAtEnd(true);
    scrollRef.current?.scrollTo({ top: 0 });
  };
  useEffect(() => onUncover(() => markReadRef.current()), []);
  const mentioned = JSON.stringify(room.participants.map(({ name, adapter, color }) => ({ name, adapter, color })));
  const people = useMemo(() => mentionable(JSON.parse(mentioned)), [mentioned]);
  const hasDraft = (each: View) => (each === 'room' ? readMessageDraft(room.id) : readMesaDraft(room.id, room.linkedSince ?? 0)).trim() !== '';
  const below = [unread && 'Mensajes nuevos', describeActivity(room)].filter(Boolean).join('. ');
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
        panelButton={panelButton}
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
          <div className="tab-list" role="tablist" aria-label="Conversaciones de la sala">
            {(['room', 'metasala'] as const).map((each) => (
              <button key={each} role="tab" aria-selected={view === each} aria-controls="chat-messages" onClick={() => show(each)}>
                {each === 'room' ? 'Sala' : 'Mesa'}
                {each !== view && hasNew(views[each], seen[each]) && <span className="tab-count"> · Nuevo</span>}
                {each !== view && hasDraft(each) && <span className="tab-count"> · Borrador</span>}
                {each === 'room' && view !== 'room' && room.raises.length > 0 && <span className="tab-count"> · {room.raises.length === 1 ? '1 propuesta' : `${room.raises.length} propuestas`}</span>}
              </button>
            ))}
          </div>
          {inMetasala && link?.role === 'host' && !reviewing && (
            <button className="small" aria-haspopup="dialog" onClick={() => setMesaOpen(true)}>Invitar a otra sala</button>
          )}
        </div>
      )}
      {inMetasala && link?.problem && <div className="offline" role="status">Sin conexión con la mesa. {link.problem}</div>}
      {room.participants.every(({ adapter }) => adapter === 'human') && (
        <section className="no-agents" aria-labelledby="no-agents-title">
          <h2 id="no-agents-title">Esta sala todavía no tiene agentes</h2>
          <p className="muted">Sumá uno para que te responda. Lo despierta la app cuando le escribís.</p>
          <button className="primary" autoFocus onClick={() => setAddingAgent(true)}>Sumar agente</button>
        </section>
      )}
      {addingAgent && <AddAgentDialog room={room} onClose={() => setAddingAgent(false)} />}
      {newAbove && !searching && <button className="small jump-new up" onClick={goToNew}>↑ Ir a lo nuevo</button>}
      <div
        id="chat-messages"
        className="messages"
        ref={scrollRef}
        role="log"
        aria-label="Mensajes"
        tabIndex={0}
        onScroll={({ currentTarget }) => setAtEnd(currentTarget.scrollTop > -END_MARGIN)}
      >
        <div className="message-list">
          {inMetasala && events?.length === 0 && <p className="notice"><span>Todavía no se dijo nada en la mesa.{link?.role === 'host' && ' Invitá a otra sala para empezar.'}</span></p>}
          {events?.map((event) => {
            const fold = folds.get(event.seq);
            const away = fold !== undefined && !unfolded.has(fold.start);
            const receipt = receipts.get(event.seq);
            return (
              <Fragment key={event.seq}>
                {days.has(event.seq) && <div className="notice day-line"><span>{describeDay(days.get(event.seq)!, today)}</span></div>}
                {event.seq === newFrom && <div className="notice new-line" ref={lineRef}><span>Nuevo desde tu última visita</span></div>}
                {away && fold.start === event.seq && (
                  <div className="fold-line">
                    <button type="button" onClick={() => unfold(fold)}>
                      {describeFold(fold)} · <span>Ver</span>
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
                    newcomers.has(event.seq)
                      ? () => setPrepared((before) => [...before, { mention: greetingFor(event) }])
                      : null
                  }
                  forYou={isForYou(event, answeredUpTo)}
                  found={event.seq === found?.seq}
                  askOpen={event.ask !== null && isAskOpen(room, event.seq)}
                  target={event.seq === target?.seq}
                  inMetasala={inMetasala}
                  openRaise={event.type === 'raise_request' && room.raises.some(({ seq }) => seq === event.seq) ? room.id : null}
                />
              </Fragment>
            );
          })}
          {events && !inMetasala && <StatusLine room={room} />}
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
      <YourTurnBar room={room} reviewing={reviewing} hidden={pendingShown} onOpen={onShowPending} />
      {inMetasala ? (
        <MetasalaBox key={room.linkedSince} room={room} onSend={() => scrollRef.current?.scrollTo({ top: 0 })} />
      ) : (
        <Composer
          room={room}
          compact={reviewing}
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

// Entró y todavía no habló: nadie lo convocó, así que está esperando que la persona lo llame.
function isNewcomer({ participants }: Room, events: RoomEvent[], { type, seq, author }: RoomEvent): boolean {
  return (
    type === 'join' &&
    participants.some(({ id, adapter, convenes }) => id === author && adapter !== 'human' && !convenes) &&
    events.some((event) => event.type === 'message' && event.author === 'human') &&
    !events.some((event) => event.seq > seq && event.author === author)
  );
}

const greetingFor = ({ authorName }: RoomEvent) => `@${authorName}, retomá mi último mensaje.`;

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
  return (
    <div className="turn-error">
      <span>{text}</span>
      {onRetry && (
        <button className="small" disabled={busy} onClick={() => run(onRetry)}>Reintentar</button>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </div>
  );
}

const VIA_MARKS: Partial<Record<Via, { label: string; title: string }>> = {
  other: {
    label: 'sin la clave de la ventana',
    title: 'Llegó por la API local sin la clave que agrega la ventana de la app: puede haberlo hecho otro programa de la PC, como un agente.',
  },
  unknown: {
    label: 'canal sin verificar',
    title: 'La app estaba abierta sin su ventana, por ejemplo con npm start: no se pudo verificar desde dónde llegó.',
  },
};

function ViaMark({ via }: { via: Via | null }) {
  const mark = via && VIA_MARKS[via];
  if (!mark) return null;
  return (
    <span className="via-mark" title={mark.title}>
      {mark.label}
    </span>
  );
}

const Files = ({ files }: { files: string[] }) => <ul className="mono">{files.map((file) => <li key={file}>{file}</li>)}</ul>;

function ReceiptLine({ receipt, name, attached, hidden }: { receipt: Receipt; name: string; attached: boolean; hidden: boolean }) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const { read, changed, commit, run } = receipt;
  const who = attached ? 'En este turno' : `${name}, en este turno`;
  const parts = describeReceipt(receipt);
  return (
    <div className={attached ? 'receipt attached' : 'receipt'} hidden={hidden}>
      <button
        type="button"
        className="receipt-line"
        aria-expanded={open}
        aria-controls={open ? detailId : undefined}
        aria-label={`${who}: ${listFormat.format(parts)}`}
        title={open ? 'Ocultar el detalle' : 'Ver qué archivos fueron y qué pidió'}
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
          {read.length > 0 && <div><dt>Leyó</dt><dd><Files files={read} /></dd></div>}
          {changed.length > 0 && <div><dt>Cambió en la copia</dt><dd><Files files={changed} /></dd></div>}
          {commit !== null && <div className="wide"><dt>Mensaje de commit que propuso</dt><dd className="mono">{commit}</dd></div>}
          {run !== null && <div className="wide"><dt>Corrida que pidió</dt><dd>{run}</dd></div>}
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
  inMetasala: boolean;
  openRaise: string | null;
}

function EventItem({ event, notice, color, people, away, foldable, open, onOpen, forYou, found, askOpen, target, agentName, receipt, attached, fresh, onRetry, onAddress, inMetasala, openRaise }: EventItemProps) {
  const sentAt = new Date(event.createdAt);
  if (event.type === 'raise_request') {
    return (
      <article className={`message${openRaise ? ' for-you' : ''}`} data-seq={event.seq} hidden={away}>
        <div className="message-author">
          <span style={{ color: color ?? undefined }}>{event.authorName}</span>
          <time className="muted" dateTime={event.createdAt} title={dateTimeFormat.format(sentAt)}>
            {timeFormat.format(sentAt)}
          </time>
          <span className={openRaise ? undefined : 'muted'}>propone para la mesa</span>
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
        {receipt && <ReceiptLine receipt={receipt} name={receipt.name ?? agentName ?? 'Un agente'} attached={attached} hidden={away} />}
        {text && (
          <div className="notice" data-seq={event.seq} tabIndex={target ? -1 : undefined} hidden={away}>
            <span>{text}</span>
            <ViaMark via={event.via} />
            {onAddress && <button className="small" onClick={onAddress}>Darle la palabra</button>}
          </div>
        )}
      </>
    );
  }
  return (
    <article
      className={`message${event.author === 'human' ? ' own' : forYou ? ' for-you' : ''}${found || (target && askOpen) ? ' found' : ''}${fresh ? ' fresh' : ''}`}
      data-seq={event.seq}
      tabIndex={target ? -1 : undefined}
      hidden={away}
    >
      <div className="message-author">
        <span style={{ color: color ?? undefined }}>{event.metasala?.voice ?? event.authorName}</span>
        <time className="muted" dateTime={event.createdAt} title={dateTimeFormat.format(sentAt)}>
          {timeFormat.format(sentAt)}
        </time>
        {event.metasala && inMetasala && event.metasala.own && <span className="muted">de esta sala</span>}
        {event.metasala && !inMetasala && <span className="muted">{event.metasala.own ? 'de esta sala, en la mesa' : 'en la mesa'}</span>}
        {event.direct && <span className="muted" title="Lo escribió la persona de esa sala, según quien lo mandó.">directo</span>}
        {event.blind && <span className="muted">a ciegas</span>}
        {event.unsent && (
          <span className="muted" title={`${event.authorName} lo escribió al terminar su turno y no lo mandó. Lo publicó la app para que no se pierda.`}>
            lo publicó la app
          </span>
        )}
        {forYou && <span>para vos</span>}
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
          <p className={askOpen ? 'message-ask' : 'message-ask closed'}>
            <strong>Te pide:</strong> <bdi>{event.ask}</bdi>{!askOpen && <span className="ask-state"> · Cerrado</span>}
          </p>
        )}
      </div>
    </article>
  );
}

function AttachedImage({ url }: { url: string }) {
  const [large, setLarge] = useState(false);
  return (
    <button
      type="button"
      className={large ? 'attached-image large' : 'attached-image'}
      aria-pressed={large}
      title={large ? 'Achicar' : 'Ver en grande'}
      onClick={() => setLarge(!large)}
    >
      <img src={url} alt="Imagen adjunta" loading="lazy" />
    </button>
  );
}
