import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import type { AdapterId } from '../shared/adapters.ts';
import { texts } from '../shared/texts/index.ts';
import { AllArchived } from './AllArchived.tsx';
import { createFirstRoom, Refusal } from './api.ts';
import { Chat, type ChatHandle } from './Chat.tsx';
import { writeCommitDrafts } from './draft.ts';
import { focusFirst, ROOM_START } from './focus.ts';
import { Offline, ReviewViews, SidebarButton, type ReviewSide } from './Frame.tsx';
import { GoToRoom } from './GoToRoom.tsx';
import { Inbox, type InboxHandle } from './Inbox.tsx';
import type { InboxItem } from './inbox.ts';
import { describeClosing } from './review.ts';
import { Review } from './Review.tsx';
import { RoomList, type RoomListHandle } from './RoomList.tsx';
import { RoomSheet } from './RoomSheet.tsx';
import { GO_TO_KEY, isKey, NEXT_WAITING_KEY, SIDES_KEY } from './shortcuts.ts';
import { unreadOf } from './unread.ts';
import { useLiveRooms } from './useLiveRooms.ts';
import { useNow } from './useNow.ts';
import { useReads } from './useReads.ts';
import { useSheet, type SheetName } from './useSheet.ts';
import { useMedia, useSide } from './useSide.ts';
import { useProblem } from './useProblem.ts';
import { useTexts } from './useTexts.ts';
import { Welcome, type Trial } from './Welcome.tsx';
import { announce, rowSummary, yourTurnOf } from './yourTurn.ts';

const LAST_ROOM = 'ultima-sala';
const readHash = () => location.hash.slice(1);
const CONTROL = ':is(button,input,textarea,select,a[href]):not(:disabled,[tabindex="-1"])';
const firstControl = (id: string) => [`#${id}`, CONTROL].join(' ');
// En una ventana angosta, el botón de una hoja está adentro del menú.
const sheetButtons = (name: SheetName | null) => [`[data-sheet="${name}"]`, '.chat-actions .more'];

interface OpenReview {
  roomId: string;
  shown: boolean;
  fromRun: string | null;
  // Si abre en el mensaje del commit.
  commit: boolean;
  // Lo que estaba abierto en «Te toca», si se llegó desde ahí: al cerrar se vuelve.
  fromInbox: string | null;
  opener: Element | null;
}

export function App() {
  // La raíz sigue al idioma aunque no escriba nada: así se redibuja también lo que arma su texto sin pedir el catálogo.
  useTexts();
  const { rooms, eventsByRoom, connected, addRooms, subscribe } = useLiveRooms();
  const { readOf, markRead } = useReads(rooms);
  const [selectedId, setSelectedId] = useState(() => readHash() || localStorage.getItem(LAST_ROOM));
  const sidebar = useSide('salas-ocultas', 800);
  const sheet = useSheet(1240);
  const [inbox, setInbox] = useState<{ start: string | null } | null>(null);
  const [trial, setTrial] = useState<Trial | null>(null);
  const [trialProblem, setTrialProblem] = useProblem();
  const [greeting, setGreeting] = useState<{ roomId: string; text: string } | null>(null);
  const tryingRef = useRef(false);
  const mountedRef = useRef(false);
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const own = (rooms ?? []).filter(({ metasala }) => !metasala);
  const listed = own.filter(({ archived }) => !archived);
  const activeRoom = trial ? undefined : (rooms?.find((room) => room.id === selectedId) ?? listed[0]);
  const activeId = activeRoom?.id;
  const now = useNow();
  const pending = activeRoom && yourTurnOf(activeRoom, now);
  const chatRef = useRef<ChatHandle>(null);
  const listRef = useRef<RoomListHandle>(null);
  const inboxRef = useRef<InboxHandle>(null);
  const [review, setReview] = useState<OpenReview | null>(null);
  const [reviewSide, setReviewSide] = useState<ReviewSide>('files');
  const [goingTo, setGoingTo] = useState(false);
  const narrow = useMedia('(max-width: 900px)');
  if (review && review.roomId !== activeId) setReview(null);
  const reviewing = review?.roomId === activeId && review?.shown === true;
  const inboxShown = inbox !== null && !reviewing;
  const chatHidden = inboxShown || (reviewing && narrow && reviewSide === 'files');
  const sheetOpen = sheet.open && !reviewing && !inboxShown && activeRoom !== undefined;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const tryNow = async (name: string, adapter: AdapterId) => {
    if (tryingRef.current) return;
    tryingRef.current = true;
    // Un reintento manda exactamente lo mismo: con otra clave, una respuesta perdida dejaría dos salas.
    const attempt = trial ?? { clientId: crypto.randomUUID(), name: name.trim(), adapter, working: true };
    setTrial({ ...attempt, working: true });
    setTrialProblem('');
    try {
      const { clientId } = attempt;
      const { room, agentName } = await createFirstRoom({ clientId, name: attempt.name, adapter: attempt.adapter });
      if (!mountedRef.current) return;
      if (!roomsRef.current?.some(({ id }) => id === room.id)) addRooms([room]);
      if (room.participants.some(({ name }) => name === agentName)) {
        setGreeting({ roomId: room.id, text: texts().welcome.greeting({ agent: agentName }) });
      }
      setSelectedId(room.id);
      location.hash = room.id;
      setTrial(null);
    } catch (error) {
      if (!mountedRef.current) return;
      if (error instanceof Refusal) {
        setTrial(null);
        setTrialProblem({ error });
      } else {
        setTrial({ ...attempt, working: false });
        setTrialProblem({ say: ({ welcome }) => welcome.unconfirmed });
      }
    } finally {
      tryingRef.current = false;
    }
  };

  const leaveTrial = () => {
    setTrial(null);
    setTrialProblem('');
  };

  const selectRoom = (id: string) => {
    if (tryingRef.current) return;
    leaveTrial();
    location.hash = id;
    setSelectedId(id);
    setInbox(null);
    setGoingTo(false);
    document.querySelector<HTMLElement>(':popover-open')?.hidePopover();
    if (drawer) focusNextRef.current = [ROOM_START];
    closeDrawers();
  };

  // El botón de un lateral fijo se va al mostrarlo y vuelve al ocultarlo: el foco pasa de uno al otro.
  const moveFocus = (id: string, opening: boolean) => {
    const button = `[aria-controls="${id}"]`;
    const active = document.activeElement;
    if (opening ? active?.matches(button) : document.getElementById(id)?.contains(active)) {
      focusNextRef.current = [opening ? firstControl(id) : button];
    }
  };
  const toggleSidebar = () => {
    if (!sidebar.open && !sheet.docked) sheet.close();
    moveFocus('room-list', !sidebar.open);
    sidebar.setOpen(!sidebar.open);
  };
  const closeSheet = () => {
    if (document.getElementById('room-sheet')?.contains(document.activeElement)) focusNextRef.current = sheetButtons(sheet.name);
    sheet.close();
  };
  const toggleSheet = (name: SheetName) => {
    if (sheet.open && sheet.name === name) return closeSheet();
    if (!sidebar.docked) sidebar.setOpen(false);
    sheet.show(name);
  };
  const goToList = (show: (list: RoomListHandle) => void, target: string) => {
    flushSync(() => {
      show(listRef.current!);
      if (!sidebar.open) toggleSidebar();
    });
    focusFirst([target]);
  };
  const closeDrawers = () => {
    if (!sidebar.docked) sidebar.setOpen(false);
    if (!sheet.docked && sheet.open) closeSheet();
  };
  const sides = `${sidebar.open} ${sheetOpen} ${sheet.name} ${inboxShown} ${reviewing} ${reviewSide}`;
  const sidesBeforeRef = useRef(sides);
  // Si un clic abrió o cerró un lateral, el segundo de un doble clic cae en lo que quedó en ese lugar.
  const ignoreRepeatedClick = (event: MouseEvent) => {
    if (event.detail < 2) sidesBeforeRef.current = sides;
    else if (sidesBeforeRef.current !== sides) {
      event.stopPropagation();
      event.preventDefault();
    }
  };
  const drawer = reviewing ? null : !sidebar.docked && sidebar.open ? 'room-list' : !sheet.docked && sheetOpen ? 'room-sheet' : null;
  const previousDrawerRef = useRef<string | null>(null);
  const focusNextRef = useRef<(string | Element | null)[] | null>(null);
  useEffect(() => {
    const previous = previousDrawerRef.current;
    previousDrawerRef.current = drawer;
    const next = focusNextRef.current;
    focusNextRef.current = null;
    if (next) focusFirst(next);
    else if (drawer && drawer !== previous) focusFirst([firstControl(drawer)]);
    else if (previous && !drawer) focusFirst(previous === 'room-sheet' ? sheetButtons(sheet.name) : [`[aria-controls="${previous}"]`]);
  }, [drawer, sidebar.open, sheet.open, sheet.name, inboxShown, reviewing]);

  useEffect(() => {
    // Al cruzar este ancho se esconde una mitad de la revisión, o se van los botones que la eligen.
    const active = document.activeElement;
    if (reviewing && (active === document.body || !active?.checkVisibility())) focusFirst(['#review-title', ROOM_START]);
  }, [narrow]);

  const openInbox = (start: string | null) => {
    focusNextRef.current = ['.inbox-view .turn-card', '#inbox-title'];
    setInbox({ start });
    closeDrawers();
  };
  const closeInbox = () => {
    focusNextRef.current = [ROOM_START];
    setInbox(null);
  };
  const openReview = (roomId: string, start: Partial<Pick<OpenReview, 'fromRun' | 'commit' | 'fromInbox'>> = {}) => {
    setReview({ roomId, shown: true, fromRun: null, commit: false, fromInbox: null, ...start, opener: document.activeElement });
    setReviewSide('files');
  };
  const hideReview = () => {
    setReview({ ...review!, shown: false });
    if (review!.fromInbox !== null) openInbox(review!.fromInbox);
    else focusNextRef.current = [review!.opener, '.room-turn .turn-card', ROOM_START];
  };
  const reviewRef = useRef(review);
  reviewRef.current = review;
  // La respuesta puede llegar cuando la persona ya está en otra sala, o revisando los cambios de otra.
  const endReview = (roomId: string) => {
    writeCommitDrafts(roomId, { draft: null, replaced: null });
    const ended = reviewRef.current;
    if (ended?.roomId !== roomId) return;
    setReview(null);
    if (!ended.shown) return;
    if (ended.fromInbox !== null) openInbox(ended.fromInbox);
    else focusNextRef.current = [ROOM_START];
  };

  const showPending = () => {
    if (reviewing) setReview({ ...review!, shown: false });
    openInbox(activeId ?? null);
  };
  const goToNextTurn = () => {
    if (inboxShown) inboxRef.current?.next();
    else openInbox(null);
  };
  // La charla de otra sala recién existe cuando React la dibuja.
  const inRoom = (roomId: string, act: (chat: ChatHandle) => void) => {
    flushSync(() => selectRoom(roomId));
    act(chatRef.current!);
  };
  const seeChat = (item: InboxItem) => inRoom(item.room.id, (chat) => ('ask' in item ? chat.showMessage(item.ask.seq) : chat.showTurn()));
  const reviewFromInbox = (item: InboxItem, { commit }: { commit: boolean }) => {
    selectRoom(item.room.id);
    openReview(item.room.id, { commit, fromInbox: item.key, fromRun: item.kind === 'run' ? item.run.id : null });
  };

  const canGoTo = !reviewing && trial?.working !== true && listed.length > 0;
  const latestRef = useRef({ selectedId, reviewing, canGoTo, selectRoom, toggleSidebar, inboxShown, drawer, toggleSheet: () => toggleSheet(sheet.name ?? 'document'), closeInbox, closeDrawers, hideReview, goToNextTurn });
  latestRef.current = { selectedId, reviewing, canGoTo, selectRoom, toggleSidebar, inboxShown, drawer, toggleSheet: () => toggleSheet(sheet.name ?? 'document'), closeInbox, closeDrawers, hideReview, goToNextTurn };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Enter apretado vuelve a tocar el botón: confirmaría solo en los que piden confirmación cambiando de nombre.
      if (event.key === 'Enter' && event.repeat && event.target instanceof HTMLButtonElement) event.preventDefault();
      if (document.querySelector('dialog[open], :popover-open')) return;
      const shortcuts = latestRef.current;
      if (event.key === 'Escape') {
        if (event.target instanceof Element && event.target.closest('form:not(.turn-body)')) return;
        if (shortcuts.reviewing) shortcuts.hideReview();
        else if (shortcuts.inboxShown && shortcuts.drawer === null) shortcuts.closeInbox();
        else shortcuts.closeDrawers();
        return;
      }
      if (!event.ctrlKey || event.shiftKey || event.metaKey) return;
      if (isKey(event, GO_TO_KEY) && !event.altKey) {
        event.preventDefault();
        if (shortcuts.canGoTo) setGoingTo(true);
        return;
      }
      if (isKey(event, NEXT_WAITING_KEY) && !event.altKey) {
        event.preventDefault();
        if (shortcuts.canGoTo) shortcuts.goToNextTurn();
        return;
      }
      if (!isKey(event, SIDES_KEY)) return;
      event.preventDefault();
      if (shortcuts.reviewing) return;
      if (!event.altKey) shortcuts.toggleSidebar();
      else if (!shortcuts.inboxShown) shortcuts.toggleSheet();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const unread = Object.fromEntries(listed.map((room) => [room.id, unreadOf(room, readOf(room.id))]));
  const elsewhere = sidebar.open ? [] : listed.filter((room) => room.id !== activeId);
  const busyElsewhere = elsewhere.some((room) => room.turn || room.status === 'limit');
  const newsElsewhere = elsewhere.some((room) => unread[room.id]);
  const needsElsewhere = elsewhere.some((room) => rowSummary(room) !== null);
  const elsewhereAlert = needsElsewhere ? 'needs' : newsElsewhere ? 'news' : busyElsewhere ? 'busy' : null;
  const chatAlert = pending && (pending.run || pending.asks.length > 0 || pending.raises.length > 0) ? 'pending' : activeRoom && unreadOf(activeRoom, readOf(activeRoom.id)) ? 'news' : null;
  const sidebarButton = !(sidebar.docked && sidebar.open) && <SidebarButton open={sidebar.open} alert={elsewhereAlert} onToggle={toggleSidebar} />;

  useEffect(() => {
    const onHashChange = () => {
      const { selectedId, selectRoom } = latestRef.current;
      if (readHash() !== selectedId) selectRoom(readHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!activeId || activeRoom?.metasala) return;
    if (!activeRoom?.archived) localStorage.setItem(LAST_ROOM, activeId);
    else if (localStorage.getItem(LAST_ROOM) === activeId) localStorage.removeItem(LAST_ROOM);
  }, [activeId, activeRoom?.archived]);

  useEffect(() => {
    if (connected && activeId) subscribe(activeId);
  }, [connected, activeId, subscribe]);

  return (
    <div className={reviewing ? 'layout reviewing' : 'layout'} onClickCapture={ignoreRepeatedClick}>
      <div className="sr-only" role="status">{pending && announce(pending)}</div>
      {reviewing && narrow && <ReviewViews side={reviewSide} alert={chatAlert} onPick={setReviewSide} />}
      {drawer && <div className="side-backdrop" onClick={closeDrawers} />}
      <RoomList
        ref={listRef}
        className={reviewing ? ' side-closed' : sidebar.className}
        inert={drawer === 'room-sheet'}
        rooms={listed}
        archived={own.filter(({ archived }) => archived)}
        activeId={inboxShown ? undefined : activeId}
        unread={unread}
        disabled={trial?.working === true}
        onSelect={selectRoom}
        onCreated={(room) => {
          addRooms([room]);
          selectRoom(room.id);
        }}
        inboxOpen={inboxShown}
        onNextTurn={canGoTo ? goToNextTurn : null}
      />
      {goingTo && (
        <GoToRoom
          rooms={listed}
          activeId={activeId}
          unread={unread}
          onPick={selectRoom}
          onClose={() => setGoingTo(false)}
        />
      )}
      {inboxShown && (
        <Inbox
          ref={inboxRef}
          rooms={listed}
          start={inbox.start}
          inert={drawer !== null}
          sidebarButton={sidebarButton}
          onClose={closeInbox}
          onSeeChat={seeChat}
          onReview={reviewFromInbox}
          onAsk={(roomId, name, path) => inRoom(roomId, (chat) => chat.askFor(name, path))}
        />
      )}
      <main className={`main${chatHidden ? ' side-closed' : ''}${sheetOpen && sheet.docked ? ' with-sheet' : ''}`} inert={drawer !== null}>
        {!connected && <Offline loaded={rooms !== null} />}
        {activeRoom ? (
          <Chat
            key={activeRoom.id}
            ref={chatRef}
            room={activeRoom}
            events={eventsByRoom[activeRoom.id]}
            reviewing={reviewing}
            sidebarButton={sidebarButton}
            sheet={sheetOpen ? sheet.name : null}
            onSheet={toggleSheet}
            greeting={greeting?.roomId === activeRoom.id ? greeting.text : null}
            onGreetingUsed={() => setGreeting(null)}
            read={readOf(activeRoom.id)}
            onRead={markRead}
            covered={drawer !== null || chatHidden}
            onShowPending={showPending}
            onReview={(fromRun, { commit }) => openReview(activeRoom.id, { fromRun, commit })}
            onGoTo={canGoTo ? () => setGoingTo(true) : null}
          />
        ) : (
          rooms && (
            <>
            {sidebarButton && <div className="welcome-bar">{sidebarButton}</div>}
            {own.length > 0 && !trial ? (
              <AllArchived
                count={own.length}
                onShow={() => goToList((list) => list.showArchived(), '.archived-rooms .room')}
                onCreate={() => goToList((list) => list.startRoom(), '#room-name')}
              />
            ) : (
              <Welcome
                trial={trial}
                problem={trialProblem}
                onTry={tryNow}
                onCreated={(room) => {
                  addRooms([room]);
                  location.hash = room.id;
                }}
              />
            )}
            </>
          )
        )}
      </main>
      {activeRoom && sheet.name && (
        <RoomSheet
          key={activeRoom.id}
          room={activeRoom}
          name={sheet.name}
          className={sheetOpen ? sheet.className : ' side-closed'}
          onClose={closeSheet}
          onReview={() => openReview(activeRoom.id)}
        />
      )}
      {activeRoom && review && (
        <Review
          key={review.roomId}
          room={activeRoom}
          shown={review.shown}
          startsInCommit={review.commit}
          className={!review.shown || (narrow && reviewSide === 'chat') ? ' side-closed' : ''}
          closeLabel={describeClosing(review.fromRun, activeRoom.run)}
          onAsk={(name, path) => {
            setReviewSide('chat');
            chatRef.current?.askFor(name, path);
          }}
          onClose={hideReview}
          onDone={() => endReview(activeRoom.id)}
        />
      )}
    </div>
  );
}
