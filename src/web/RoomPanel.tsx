import type { KeyboardEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { ChangesTab } from './ChangesTab.tsx';
import { DocumentTab } from './DocumentTab.tsx';
import type { PanelTab } from './panelTab.ts';
import { PendingTab } from './PendingTab.tsx';
import { pendingKeys, yourTurnOf } from './yourTurn.ts';

const TABS: Record<PanelTab, string> = { pending: 'Te toca', document: 'Documento', changes: 'Cambios' };

interface RoomPanelProps {
  room: Room;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  open: boolean;
  reviewing: boolean;
  className: string;
  onClose: () => void;
  onAnswer: (name: string) => void;
  onShowMessage: (seq: number) => void;
  onReview: (fromRun: string | null) => void;
}

export function RoomPanel({ room, tab: wantedTab, onTab, open, reviewing, className, onClose, onAnswer, onShowMessage, onReview }: RoomPanelProps) {
  const tabs = (Object.keys(TABS) as PanelTab[]).filter(
    (id) => id !== 'changes' || room.editor !== null || room.pendingChanges > 0,
  );
  const tab = tabs.includes(wantedTab) ? wantedTab : 'document';
  const waiting = pendingKeys(yourTurnOf(room)).length;
  const goTo = (next: PanelTab) => {
    onTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  const onTabKey = (event: KeyboardEvent) => {
    const at = tabs.indexOf(tab);
    const target = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    goTo(tabs.at(target % tabs.length)!);
  };
  return (
    <aside id="room-panel" className={`panel${className}`} aria-label="Te toca, documento y cambios">
      <div className="tabs">
        <div className="tab-list" role="tablist" aria-label="Panel de la sala" onKeyDown={onTabKey}>
          {tabs.map((id) => (
            <button
              key={id}
              id={`tab-${id}`}
              role="tab"
              tabIndex={tab === id ? undefined : -1}
              aria-selected={tab === id}
              aria-controls="panel-content"
              onClick={() => onTab(id)}
            >
              {TABS[id]}{id === 'pending' && waiting > 0 && <span className="tab-count"> {waiting}</span>}
            </button>
          ))}
        </div>
        <button className="small" title="Ocultar el panel (Ctrl+Alt+B)" onClick={onClose}>Cerrar</button>
      </div>
      <div id="panel-content" className="panel-content" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'pending' && open && (
          <PendingTab room={room} reviewing={reviewing} onAnswer={onAnswer} onShowMessage={onShowMessage} onReview={onReview} />
        )}
        {tab === 'document' && <DocumentTab room={room} />}
        {tab === 'changes' && <ChangesTab room={room} onReview={() => onReview(null)} />}
      </div>
    </aside>
  );
}
