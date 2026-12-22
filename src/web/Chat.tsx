import { Fragment, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import type { Room, RoomEvent, Via } from '../shared/types.ts';
import { AddAgentDialog } from './AddAgent.tsx';
import { attachmentUrl, retryTurn } from './api.ts';
import { Composer } from './Composer.tsx';
import { dateTimeFormat, daysOf, describeDay, timeFormat } from './days.ts';
import { keepRaiseDrafts } from './draft.ts';
import { describeFold, foldsOf, type Fold } from './folds.ts';
import { MessageBody } from './MessageBody.tsx';
import { RaiseActions } from './RaiseActions.tsx';
import { mentionable, type Mentionable } from './mentions.ts';
import { hasNew, isLinked, readUpTo, viewsOf, waitingNote, type Seen, type View } from './metasala.ts';
import { MetasalaBox } from './MetasalaBox.tsx';
import { MetasalaDialog } from './MetasalaDialog.tsx';
import { describeNotice, groupPasses, lastOwnSeq } from './notices.ts';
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
}

export function Chat({ ref, room, events: allEvents, reviewing, pendingShown, sidebarButton, panelButton, greeting, onGreetingUsed, read, onRead, covered, onShowPending }: ChatProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [prepared, setPrepared] = useState<Prepared[]>([]);
  const [addingAgent, setAddingAgent] = useState(false);
  const [mesaOpen, setMesaOpen] = useState(false);
  const linked = isLinked(room);
  const [view, setView] = useState<View>('room');
  const views = useMemo(() => (allEvents && linked ? viewsOf(allEvents, room.linkedSince ?? 0) : null), [allEvents, linked, room.linkedSince]);
  const inMetasala = views !== null && view === 'metasala';
  const { status: link, setStatus: setLink } = useMetasala(room.id, linked);
  const events = views ? views[view] : allEvents;
  const [seen, setSeen] = useState<Seen>(() => ({ room: read ?? 0, metasala: read ?? 0 }));
  const notices = useMemo(() => groupPasses(events ?? []), [events]);
  const days = useMemo(() => daysOf(events ?? [], notices), [events, notices]);
  const today = useToday();
  const answeredUpTo = useMemo(() => lastOwnSeq(events ?? []), [events]);
  const folds = useMemo(() => foldsOf(events ?? [], notices, days, answeredUpTo), [events, notices, days, answeredUpTo]);
  const [unfolded, setUnfolded] = useState(() => unfoldedByRoom.get(room.id) ?? new Set<number>());
  useEffect(() => {
    unfoldedByRoom.set(room.id, unfolded);
  }, [room.id, unfolded]);
  useEffect(() => keepRaiseDrafts(room.id, room.raises.map(({ seq }) => seq)), [room.id, room.raises]);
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
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'f') return;
      if (covered || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      document.querySelector<HTMLElement>(':popover-open')?.hidePopover();
      if (searchRef.current) searchRef.current.select();
      else {
        beforeSearchRef.current = document.activeElement;
        setSearching(true);
      }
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
  const unfold = ({ start, firstMessage }: Fold) => {
    setUnfolded((before) => new Set(before).add(start));
    goTo(firstMessage);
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
  useImperativeHandle(
    ref,
    () => ({
      showMessage: showAsked,
      answer: (name) => setPrepared((before) => [...before, { mention: `@${name},` }]),
      askFor: (name, path) => setPrepared((before) => [...before, { name, path }]),
    }),
    [],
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
    setAtEnd(true);
    scrollRef.current?.scrollTo({ top: 0 });
  };
  useEffect(() => onUncover(() => markReadRef.current()), []);
  const mentioned = JSON.stringify(room.participants.map(({ name, adapter, color }) => ({ name, adapter, color })));
  const people = useMemo(() => mentionable(JSON.parse(mentioned)), [mentioned]);
  const below = [unread && 'Mensajes nuevos', describeActivity(room)].filter(Boolean).join('. ');
  const goToNew = () => {
    const scroller = scrollRef.current!;
    const toTop = lineRef.current!.getBoundingClientRect().top - scroller.getBoundingClientRect().top - END_MARGIN;
    scroller.scrollTop = Math.min(-1, scroller.scrollTop + toTop);
    scroller.focus({ preventScroll: true });
  };

  return (
    <>
      <RoomHeader room={room} compact={reviewing} sidebarButton={sidebarButton} panelButton={panelButton} onMesa={() => setMesaOpen(true)} />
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
                  onRetry={canRetry(room, events, event) ? () => retryTurn(room.id, event.turn!.id) : null}
                  onAddress={
                    isNewcomer(room, events, event)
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
        <MetasalaBox room={room} onSend={() => scrollRef.current?.scrollTo({ top: 0 })} />
      ) : (
        <Composer
          room={room}
          compact={reviewing}
          prepared={prepared}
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

function RepoFiles({ title, files, hidden }: { title: string; files: string[]; hidden: boolean }) {
  return (
    <details className="repo-files" hidden={hidden}>
      <summary>{title} {files.length === 1 ? '1 archivo' : `${files.length} archivos`} del repo</summary>
      <ul className="mono">{files.map((file) => <li key={file}>{file}</li>)}</ul>
    </details>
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
  onRetry: (() => Promise<unknown>) | null;
  onAddress: (() => void) | null;
  inMetasala: boolean;
  openRaise: string | null;
}

function EventItem({ event, notice, color, people, away, foldable, open, onOpen, forYou, found, askOpen, target, agentName, onRetry, onAddress, inMetasala, openRaise }: EventItemProps) {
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
    if (!text && event.repoFiles.length === 0 && event.repoChanged.length === 0) return null;
    return (
      <>
        {event.repoFiles.length > 0 && <RepoFiles title={`${agentName} consultó`} files={event.repoFiles} hidden={away} />}
        {event.repoChanged.length > 0 && <RepoFiles title={`${agentName} cambió en la copia`} files={event.repoChanged} hidden={away} />}
        {text && (
          <div className="notice" hidden={away}>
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
      className={`message${event.author === 'human' ? ' own' : forYou ? ' for-you' : ''}${found || (target && askOpen) ? ' found' : ''}`}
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
