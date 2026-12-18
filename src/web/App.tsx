import { useEffect, useRef, useState } from 'react';
import type { AdapterId } from '../shared/adapters.ts';
import { createFirstRoom, Refusal } from './api.ts';
import { Chat } from './Chat.tsx';
import { RoomList } from './RoomList.tsx';
import { RoomPanel, type PanelTab } from './RoomPanel.tsx';
import { useLiveRooms } from './useLiveRooms.ts';
import { Welcome, type Trial } from './Welcome.tsx';

const LAST_ROOM = 'ultima-sala';
const readHash = () => location.hash.slice(1);

export function App() {
  const { rooms, eventsByRoom, connected, addRooms, subscribe } = useLiveRooms();
  const [selectedId, setSelectedId] = useState(() => readHash() || localStorage.getItem(LAST_ROOM));
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>('agents');
  const [trial, setTrial] = useState<Trial | null>(null);
  const [trialProblem, setTrialProblem] = useState('');
  const [greeting, setGreeting] = useState<{ roomId: string; text: string } | null>(null);
  const tryingRef = useRef(false);
  const mountedRef = useRef(false);
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const activeRoom = trial ? undefined : (rooms?.find((room) => room.id === selectedId) ?? rooms?.[0]);
  const activeId = activeRoom?.id;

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
    <div className="layout">
      <RoomList
        rooms={rooms ?? []}
        activeId={activeId}
        disabled={trial?.working === true}
        onSelect={(id) => {
          if (tryingRef.current) return;
          leaveTrial();
          location.hash = id;
        }}
        onCreated={(room) => {
          addRooms([room]);
          if (tryingRef.current) return;
          leaveTrial();
          location.hash = room.id;
        }}
      />
      <main className="main">
        {!connected && (
          <div className="offline" role="status">
            {rooms ? 'Sin conexión con el servidor. Reintentando…' : 'Conectando con el servidor…'}
          </div>
        )}
        {activeRoom ? (
          <Chat
            key={activeRoom.id}
            room={activeRoom}
            events={eventsByRoom[activeRoom.id]}
            panelOpen={panelOpen}
            greeting={greeting?.roomId === activeRoom.id ? greeting.text : null}
            onGreetingUsed={() => setGreeting(null)}
            onTogglePanel={() => setPanelOpen(!panelOpen)}
            onShowChanges={() => {
              setPanelTab('changes');
              setPanelOpen(true);
            }}
          />
        ) : (
          rooms && (
            <Welcome
              trial={trial}
              problem={trialProblem}
              onTry={tryNow}
              onCreated={(room) => {
                addRooms([room]);
                location.hash = room.id;
              }}
            />
          )
        )}
      </main>
      {activeRoom && (
        <RoomPanel
          key={activeRoom.id}
          room={activeRoom}
          tab={panelTab}
          onTab={setPanelTab}
          open={panelOpen}
          onClose={() => setPanelOpen(false)}
        />
      )}
    </div>
  );
}
