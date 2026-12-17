import { useEffect, useState } from 'react';
import { Chat } from './Chat.tsx';
import { RoomList } from './RoomList.tsx';
import { RoomPanel, type PanelTab } from './RoomPanel.tsx';
import { useLiveRooms } from './useLiveRooms.ts';
import { Welcome } from './Welcome.tsx';

const LAST_ROOM = 'ultima-sala';
const readHash = () => location.hash.slice(1);

export function App() {
  const { rooms, eventsByRoom, connected, addRooms, subscribe } = useLiveRooms();
  const [selectedId, setSelectedId] = useState(() => readHash() || localStorage.getItem(LAST_ROOM));
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>('agents');
  const activeRoom = rooms?.find((room) => room.id === selectedId) ?? rooms?.[0];
  const activeId = activeRoom?.id;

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
        onSelect={(id) => {
          location.hash = id;
        }}
        onCreated={(room) => {
          addRooms([room]);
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
            onTogglePanel={() => setPanelOpen(!panelOpen)}
            onShowChanges={() => {
              setPanelTab('changes');
              setPanelOpen(true);
            }}
          />
        ) : (
          rooms && (
            <Welcome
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
