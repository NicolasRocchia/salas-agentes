import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { AdapterId } from '../shared/adapters.ts';
import { createFirstRoom, Refusal } from './api.ts';
import { Chat, type ChatHandle } from './Chat.tsx';
import { writeCommitDrafts } from './draft.ts';
import { focusFirst, ROOM_START } from './focus.ts';
import { GoToRoom } from './GoToRoom.tsx';
import { nextWaiting } from './inbox.ts';
import { describeClosing, returnsToRun } from './review.ts';
import { Review } from './Review.tsx';
import { RoomList } from './RoomList.tsx';
import { RoomPanel } from './RoomPanel.tsx';
import { GO_TO_KEY, isKey, NEXT_WAITING_KEY, SIDES_KEY } from './shortcuts.ts';
import { unreadOf } from './unread.ts';
import { useLiveRooms } from './useLiveRooms.ts';
import { usePanelTab } from './usePanelTab.ts';
import { useReads } from './useReads.ts';
import { useMedia, useSide } from './useSide.ts';
import { useProblem } from './useProblem.ts';
import { useTexts } from './useTexts.ts';
import { Welcome, type Trial } from './Welcome.tsx';
import { announce, pendingKeys, rowSummary, yourTurnOf } from './yourTurn.ts';

const LAST_ROOM = 'ultima-sala';
// Con el panel encima, la charla está inerte.
const AFTER_REVIEW = [ROOM_START, '#tab-pending'];
const readHash = () => location.hash.slice(1);
const firstControl = (id: string) =>
  `#${id} :is(button, input, textarea, select, a[href]):not(:disabled, [tabindex="-1"])`;

interface OpenReview {
  roomId: string;
  shown: boolean;
  fromRun: string | null;
  opener: Element | null;
}

export function App() {
  // La raíz sigue al idioma aunque no escriba nada: así se redibuja también lo que arma su texto sin pedir el catálogo.
  useTexts();
  const { rooms, eventsByRoom, connected, addRooms, subscribe } = useLiveRooms();
  const { readOf, markRead } = useReads(rooms);
  const [selectedId, setSelectedId] = useState(() => readHash() || localStorage.getItem(LAST_ROOM));
  const sidebar = useSide('salas-ocultas', 800);
  const panel = useSide('panel-oculto', 1100);
  const [trial, setTrial] = useState<Trial | null>(null);
  const [trialProblem, setTrialProblem] = useProblem();
  const [greeting, setGreeting] = useState<{ roomId: string; text: string } | null>(null);
  const tryingRef = useRef(false);
  const mountedRef = useRef(false);
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const listed = (rooms ?? []).filter(({ metasala }) => !metasala);
  const activeRoom = trial ? undefined : (rooms?.find((room) => room.id === selectedId) ?? listed[0]);
  const activeId = activeRoom?.id;
  const pending = activeRoom && yourTurnOf(activeRoom);
  const { tab, pick } = usePanelTab(activeId, pending ? pendingKeys(pending) : []);
  const chatRef = useRef<ChatHandle>(null);
  const [review, setReview] = useState<OpenReview | null>(null);
  const [reviewSide, setReviewSide] = useState<'files' | 'chat'>('files');
  const [goingTo, setGoingTo] = useState(false);
  const narrow = useMedia('(max-width: 900px)');
  if (review && review.roomId !== activeId) setReview(null);
  const reviewing = review?.roomId === activeId && review?.shown === true;
  const chatHidden = reviewing && narrow && reviewSide === 'files';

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
        setGreeting({ roomId: room.id, text: `@${agentName} presentate y contame qué podés hacer en esta sala.` });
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
    if (!sidebar.open && !panel.docked) panel.setOpen(false);
    moveFocus('room-list', !sidebar.open);
    sidebar.setOpen(!sidebar.open);
  };
  const togglePanel = () => {
    if (!panel.open && !sidebar.docked) sidebar.setOpen(false);
    moveFocus('room-panel', !panel.open);
    panel.setOpen(!panel.open);
  };
  const closeDrawers = () => {
    if (!sidebar.docked) sidebar.setOpen(false);
    if (!panel.docked) panel.setOpen(false);
  };
  const sides = `${sidebar.open} ${panel.open} ${reviewing} ${reviewSide}`;
  const sidesBeforeRef = useRef(sides);
  // Si un clic abrió o cerró un lateral, el segundo de un doble clic cae en lo que quedó en ese lugar.
  const ignoreRepeatedClick = (event: MouseEvent) => {
    if (event.detail < 2) sidesBeforeRef.current = sides;
    else if (sidesBeforeRef.current !== sides) event.stopPropagation();
  };
  const drawer = reviewing ? null : !sidebar.docked && sidebar.open ? 'room-list' : !panel.docked && panel.open ? 'room-panel' : null;
  const previousDrawerRef = useRef<string | null>(null);
  const focusNextRef = useRef<(string | Element | null)[] | null>(null);
  const leavePanel = (target: string) => {
    if (panel.docked) return;
    focusNextRef.current = [target];
    panel.setOpen(false);
  };

  useEffect(() => {
    const previous = previousDrawerRef.current;
    previousDrawerRef.current = drawer;
    const next = focusNextRef.current;
    focusNextRef.current = null;
    if (next) focusFirst(next);
    else if (drawer && drawer !== previous) focusFirst([firstControl(drawer)]);
    else if (previous && !drawer) focusFirst([`[aria-controls="${previous}"]`]);
  }, [drawer, sidebar.open, panel.open, reviewing]);

  useEffect(() => {
    // Al cruzar este ancho se esconde una mitad de la revisión, o se van los botones que la eligen.
    const active = document.activeElement;
    if (reviewing && (active === document.body || !active?.checkVisibility())) focusFirst(['#review-title', ROOM_START]);
  }, [narrow]);

  const openReview = (fromRun: string | null) => {
    if (!activeId) return;
    setReview({ roomId: activeId, shown: true, fromRun, opener: document.activeElement });
    setReviewSide('files');
  };
  const hideReview = () => {
    focusNextRef.current = [review!.opener, ...AFTER_REVIEW];
    setReview({ ...review!, shown: false });
    // Si el ancho de la ventana cambió durante la revisión, el panel pudo quedar cerrado con el permiso adentro.
    if (!panel.open && returnsToRun(review!.fromRun, activeRoom!.run)) {
      pick('pending');
      togglePanel();
    }
  };
  // La respuesta puede llegar cuando la persona ya está en otra sala, o revisando los cambios de otra.
  const endReview = (roomId: string) => {
    writeCommitDrafts(roomId, { draft: null, replaced: null });
    setReview((current) => {
      if (current?.roomId !== roomId) return current;
      if (current.shown) focusNextRef.current = AFTER_REVIEW;
      return null;
    });
  };

  const showPending = () => {
    pick('pending');
    if (reviewing) hideReview();
    if (panel.open && !reviewing) document.getElementById('tab-pending')?.focus();
    else focusNextRef.current = ['#tab-pending'];
    if (!panel.open) togglePanel();
  };
  // Si la única sala que espera es esta, muestra qué espera.
  const goToNextTurn = () => {
    const next = nextWaiting(listed, activeId);
    if (next === activeId) showPending();
    else if (next !== null) selectRoom(next);
  };

  const canGoTo = !reviewing && trial?.working !== true && listed.length > 0;
  const latestRef = useRef({ selectedId, reviewing, canGoTo, selectRoom, toggleSidebar, togglePanel, closeDrawers, hideReview, goToNextTurn });
  latestRef.current = { selectedId, reviewing, canGoTo, selectRoom, toggleSidebar, togglePanel, closeDrawers, hideReview, goToNextTurn };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Enter apretado vuelve a tocar el botón: confirmaría solo en los que piden confirmación cambiando de nombre.
      if (event.key === 'Enter' && event.repeat && event.target instanceof HTMLButtonElement) event.preventDefault();
      if (document.querySelector('dialog[open], :popover-open')) return;
      const shortcuts = latestRef.current;
      if (event.key === 'Escape') {
        if (event.target instanceof Element && event.target.closest('form')) return;
        if (shortcuts.reviewing) shortcuts.hideReview();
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
      if (event.altKey) shortcuts.togglePanel();
      else shortcuts.toggleSidebar();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const unread = Object.fromEntries(listed.map((room) => [room.id, unreadOf(room, readOf(room.id))]));
  const elsewhere = sidebar.open ? [] : listed.filter((room) => room.id !== activeId);
  const busyElsewhere = elsewhere.some((room) => room.turn || room.status === 'limit');
  const newsElsewhere = elsewhere.some((room) => unread[room.id]);
  const needsElsewhere = elsewhere.some((room) => rowSummary(room) !== null);
  const elsewhereAlert = needsElsewhere
    ? ', otra sala te necesita'
    : newsElsewhere
      ? ', hay mensajes nuevos en otra sala'
      : busyElsewhere
        ? ', hay actividad en otra sala'
        : null;
  const chatAlert = pending && (pending.run || pending.asks.length > 0 || pending.raises.length > 0) ? 'pending' : activeRoom && unreadOf(activeRoom, readOf(activeRoom.id)) ? 'news' : null;
  const sidebarButton = !(sidebar.docked && sidebar.open) && (
    <button
      className="plain"
      aria-expanded={sidebar.open}
      aria-controls="room-list"
      title="Mostrar las salas. Ctrl+B las muestra o las oculta. Ctrl+K busca una. Ctrl+J abre la próxima que te espera."
      onClick={toggleSidebar}
    >
      Salas{elsewhereAlert && <span className={needsElsewhere ? 'side-alert your-turn-mark' : 'side-alert'} role="img" aria-label={elsewhereAlert}> ●</span>}
    </button>
  );
  const panelButton = !(panel.docked && panel.open) && (
    <button
      className="plain"
      aria-expanded={panel.open}
      aria-controls="room-panel"
      title="Mostrar el panel. Ctrl+Alt+B lo muestra o lo oculta."
      onClick={togglePanel}
    >
      Panel
    </button>
  );

  useEffect(() => {
    const onHashChange = () => {
      const { selectedId, selectRoom } = latestRef.current;
      if (readHash() !== selectedId) selectRoom(readHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (activeId && !activeRoom?.metasala) localStorage.setItem(LAST_ROOM, activeId);
  }, [activeId]);

  useEffect(() => {
    if (connected && activeId) subscribe(activeId);
  }, [connected, activeId, subscribe]);

  return (
    <div className={reviewing ? 'layout reviewing' : 'layout'} onClickCapture={ignoreRepeatedClick}>
      <div className="sr-only" role="status">{pending && announce(pending)}</div>
      {reviewing && narrow && (
        <div className="review-views" role="group" aria-label="Qué ver">
          <button aria-pressed={reviewSide === 'files'} onClick={() => setReviewSide('files')}>Archivos</button>
          <button aria-pressed={reviewSide === 'chat'} onClick={() => setReviewSide('chat')}>
            Charla{chatAlert && <span className={chatAlert === 'pending' ? 'side-alert your-turn-mark' : 'side-alert'} role="img" aria-label={chatAlert === 'pending' ? ', te toca a vos' : ', hay mensajes nuevos'}> ●</span>}
          </button>
        </div>
      )}
      {drawer && <div className="side-backdrop" onClick={closeDrawers} />}
      <RoomList
        className={reviewing ? ' side-closed' : sidebar.className}
        inert={drawer === 'room-panel'}
        rooms={listed}
        activeId={activeId}
        unread={unread}
        disabled={trial?.working === true}
        onSelect={selectRoom}
        onCreated={(room) => {
          addRooms([room]);
          selectRoom(room.id);
        }}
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
      <main className={chatHidden ? 'main side-closed' : 'main'} inert={drawer !== null}>
        {!connected && (
          <div className="offline" role="status">
            {rooms ? 'Sin conexión con el servidor. Reintentando…' : 'Conectando con el servidor…'}
          </div>
        )}
        {activeRoom ? (
          <Chat
            key={activeRoom.id}
            ref={chatRef}
            room={activeRoom}
            events={eventsByRoom[activeRoom.id]}
            reviewing={reviewing}
            pendingShown={panel.open && tab === 'pending' && !reviewing}
            sidebarButton={sidebarButton}
            panelButton={panelButton}
            greeting={greeting?.roomId === activeRoom.id ? greeting.text : null}
            onGreetingUsed={() => setGreeting(null)}
            read={readOf(activeRoom.id)}
            onRead={markRead}
            covered={drawer !== null || chatHidden}
            onShowPending={showPending}
            onGoTo={canGoTo ? () => setGoingTo(true) : null}
          />
        ) : (
          rooms && (
            <>
            {sidebarButton && <div className="welcome-bar">{sidebarButton}</div>}
            <Welcome
              trial={trial}
              problem={trialProblem}
              onTry={tryNow}
              onCreated={(room) => {
                addRooms([room]);
                location.hash = room.id;
              }}
            />
            </>
          )
        )}
      </main>
      {activeRoom && (
        <RoomPanel
          key={activeRoom.id}
          room={activeRoom}
          tab={tab}
          onTab={pick}
          open={panel.open}
          reviewing={reviewing}
          className={reviewing ? ' side-closed' : panel.className}
          onClose={() => panel.setOpen(false)}
          onAnswer={(name) => {
            leavePanel('#message');
            chatRef.current?.answer(name);
          }}
          onShowMessage={(seq) => {
            leavePanel('.messages');
            chatRef.current?.showMessage(seq);
          }}
          onReview={openReview}
        />
      )}
      {activeRoom && review && (
        <Review
          room={activeRoom}
          shown={review.shown}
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
