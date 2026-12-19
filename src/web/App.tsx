import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { AdapterId } from '../shared/adapters.ts';
import { createFirstRoom, Refusal } from './api.ts';
import { Chat, type ChatHandle } from './Chat.tsx';
import { writeCommitDraft } from './draft.ts';
import { Review } from './Review.tsx';
import { RoomList } from './RoomList.tsx';
import { RoomPanel } from './RoomPanel.tsx';
import { unreadOf } from './unread.ts';
import { useLiveRooms } from './useLiveRooms.ts';
import { usePanelTab } from './usePanelTab.ts';
import { useReads } from './useReads.ts';
import { useMedia, useSide } from './useSide.ts';
import { Welcome, type Trial } from './Welcome.tsx';
import { announce, pendingKeys, rowSummary, yourTurnOf } from './yourTurn.ts';

const LAST_ROOM = 'ultima-sala';
const ROOM_START = '.no-agents .primary, .composer textarea';
// Con el panel encima, la charla está inerte.
const AFTER_REVIEW = [ROOM_START, '#tab-pending'];
const readHash = () => location.hash.slice(1);

interface OpenReview {
  roomId: string;
  shown: boolean;
  fromRun: boolean;
  opener: Element | null;
}

// Uno escondido, inerte o que ya no está no recibe el foco: se prueba con el que sigue.
function focusFirst(targets: (string | Element | null)[]) {
  for (const target of targets) {
    const element = typeof target === 'string' ? document.querySelector(target) : target;
    if (!(element instanceof HTMLElement)) continue;
    element.focus();
    if (document.activeElement === element) return;
  }
}

export function App() {
  const { rooms, eventsByRoom, connected, addRooms, subscribe } = useLiveRooms();
  const { readOf, markRead } = useReads(rooms);
  const [selectedId, setSelectedId] = useState(() => readHash() || localStorage.getItem(LAST_ROOM));
  const sidebar = useSide('salas-ocultas', 800);
  const panel = useSide('panel-oculto', 1200);
  const [trial, setTrial] = useState<Trial | null>(null);
  const [trialProblem, setTrialProblem] = useState('');
  const [greeting, setGreeting] = useState<{ roomId: string; text: string } | null>(null);
  const tryingRef = useRef(false);
  const mountedRef = useRef(false);
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const activeRoom = trial ? undefined : (rooms?.find((room) => room.id === selectedId) ?? rooms?.[0]);
  const activeId = activeRoom?.id;
  const pending = activeRoom && yourTurnOf(activeRoom);
  const { tab, pick } = usePanelTab(activeId, pending ? pendingKeys(pending) : []);
  const chatRef = useRef<ChatHandle>(null);
  const [review, setReview] = useState<OpenReview | null>(null);
  const [reviewSide, setReviewSide] = useState<'files' | 'chat'>('files');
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
        setTrialProblem(error.message);
      } else {
        setTrial({ ...attempt, working: false });
        setTrialProblem('No pude confirmar que la sala se creó. Reintentá.');
      }
    } finally {
      tryingRef.current = false;
    }
  };

  const leaveTrial = () => {
    setTrial(null);
    setTrialProblem('');
  };

  const releaseFocus = (id: string) => {
    if (document.getElementById(id)?.contains(document.activeElement)) {
      document.querySelector<HTMLElement>(`[aria-controls="${id}"]`)?.focus();
    }
  };
  const toggleSidebar = () => {
    if (!sidebar.open && !panel.docked) panel.setOpen(false);
    if (sidebar.open && sidebar.docked) releaseFocus('room-list');
    sidebar.setOpen(!sidebar.open);
  };
  const togglePanel = () => {
    if (!panel.open && !sidebar.docked) sidebar.setOpen(false);
    if (panel.open && panel.docked) releaseFocus('room-panel');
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
    else if (drawer) focusFirst([`#${drawer} :is(button, input, textarea, select, a[href]):not(:disabled, [tabindex="-1"])`]);
    else if (previous) focusFirst([`[aria-controls="${previous}"]`]);
  }, [drawer, panel.open, reviewing]);

  useEffect(() => {
    // Al cruzar este ancho se esconde una mitad de la revisión, o se van los botones que la eligen.
    const active = document.activeElement;
    if (reviewing && (active === document.body || !active?.checkVisibility())) focusFirst(['#review-title', ROOM_START]);
  }, [narrow]);

  const openReview = (fromRun: boolean) => {
    if (!activeId) return;
    setReview({ roomId: activeId, shown: true, fromRun, opener: document.activeElement });
    setReviewSide('files');
  };
  const hideReview = () => {
    focusNextRef.current = [review!.opener, ...AFTER_REVIEW];
    setReview({ ...review!, shown: false });
  };
  // La respuesta puede llegar cuando la persona ya está en otra sala, o revisando los cambios de otra.
  const endReview = (roomId: string) => {
    writeCommitDraft(roomId, null);
    setReview((current) => {
      if (current?.roomId !== roomId) return current;
      if (current.shown) focusNextRef.current = AFTER_REVIEW;
      return null;
    });
  };

  const shortcutsRef = useRef({ reviewing, toggleSidebar, togglePanel, closeDrawers, hideReview });
  shortcutsRef.current = { reviewing, toggleSidebar, togglePanel, closeDrawers, hideReview };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open], :popover-open')) return;
      const shortcuts = shortcutsRef.current;
      if (event.key === 'Escape') {
        if (event.target instanceof Element && event.target.closest('form')) return;
        if (shortcuts.reviewing) shortcuts.hideReview();
        else shortcuts.closeDrawers();
        return;
      }
      if (!event.ctrlKey || event.shiftKey || event.metaKey || event.key.toLowerCase() !== 'b') return;
      event.preventDefault();
      if (shortcuts.reviewing) return;
      if (event.altKey) shortcuts.togglePanel();
      else shortcuts.toggleSidebar();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const elsewhere = sidebar.open ? [] : (rooms ?? []).filter((room) => room.id !== activeId);
  const busyElsewhere = elsewhere.some((room) => room.turn || room.status === 'limit');
  const newsElsewhere = elsewhere.some((room) => unreadOf(room, readOf(room.id)));
  const needsElsewhere = elsewhere.some((room) => rowSummary(room) !== null);
  const elsewhereAlert = needsElsewhere
    ? ', otra sala te necesita'
    : newsElsewhere
      ? ', hay mensajes nuevos en otra sala'
      : busyElsewhere
        ? ', hay actividad en otra sala'
        : null;
  const chatAlert = pending && (pending.run || pending.asks.length > 0) ? 'pending' : activeRoom && unreadOf(activeRoom, readOf(activeRoom.id)) ? 'news' : null;
  const sidebarButton = (
    <button
      className="plain"
      aria-expanded={sidebar.open}
      aria-controls="room-list"
      title="Mostrar u ocultar las salas (Ctrl+B)"
      onClick={toggleSidebar}
    >
      Salas{elsewhereAlert && <span className={needsElsewhere ? 'side-alert your-turn-mark' : 'side-alert'} role="img" aria-label={elsewhereAlert}> ●</span>}
    </button>
  );

  useEffect(() => {
    const onHashChange = () => setSelectedId(readHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (activeId) localStorage.setItem(LAST_ROOM, activeId);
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
        rooms={rooms ?? []}
        activeId={activeId}
        unread={Object.fromEntries((rooms ?? []).map((room) => [room.id, unreadOf(room, readOf(room.id))]))}
        disabled={trial?.working === true}
        onSelect={(id) => {
          if (tryingRef.current) return;
          leaveTrial();
          location.hash = id;
          setSelectedId(id);
          if (!sidebar.docked) {
            if (sidebar.open) focusNextRef.current = [ROOM_START];
            sidebar.setOpen(false);
          }
        }}
        onCreated={(room) => {
          addRooms([room]);
          if (tryingRef.current) return;
          leaveTrial();
          location.hash = room.id;
          setSelectedId(room.id);
          if (!sidebar.docked) {
            if (sidebar.open) focusNextRef.current = [ROOM_START];
            sidebar.setOpen(false);
          }
        }}
      />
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
            panelOpen={panel.open}
            pendingShown={panel.open && tab === 'pending' && !reviewing}
            sidebarButton={sidebarButton}
            greeting={greeting?.roomId === activeRoom.id ? greeting.text : null}
            onGreetingUsed={() => setGreeting(null)}
            read={readOf(activeRoom.id)}
            onRead={markRead}
            covered={drawer !== null || chatHidden}
            onTogglePanel={togglePanel}
            onShowPending={() => {
              pick('pending');
              if (reviewing) hideReview();
              else if (panel.open) document.getElementById('tab-pending')?.focus();
              focusNextRef.current = ['#tab-pending'];
              if (!panel.open) togglePanel();
            }}
          />
        ) : (
          rooms && (
            <>
            <div className="welcome-bar">{sidebarButton}</div>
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
          className={reviewing ? ' side-closed' : panel.className}
          onClose={() => panel.setOpen(false)}
          onAnswer={(name) => {
            leavePanel('.composer textarea');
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
          closeLabel={review.fromRun && activeRoom.run?.state === 'pending' ? 'Volver al permiso' : 'Cerrar'}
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
