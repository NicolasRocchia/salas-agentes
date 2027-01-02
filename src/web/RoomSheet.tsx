import type { Room } from '../shared/types.ts';
import { AgentList } from './Agents.tsx';
import { ChangesTab } from './ChangesTab.tsx';
import { DocumentTab } from './DocumentTab.tsx';
import { RoomSettings } from './RoomSettings.tsx';
import { combo, SIDES_KEY } from './shortcuts.ts';
import type { SheetName } from './useSheet.ts';
import { useTexts } from './useTexts.ts';

interface RoomSheetProps {
  room: Room;
  name: SheetName;
  className: string;
  onClose: () => void;
  onReview: () => void;
}

export function RoomSheet({ room, name, className, onClose, onReview }: RoomSheetProps) {
  const { frame: t, keys, actions } = useTexts();
  return (
    <aside id="room-sheet" className={`sheet${className}`} aria-labelledby="sheet-title">
      <div className="sheet-head">
        <h2 id="sheet-title">{t.sheets[name]}</h2>
        <button className="plain" title={t.closeSheet({ shortcut: combo(keys.ctrl, keys.alt, SIDES_KEY) })} onClick={onClose}>{actions.close}</button>
      </div>
      <div key={name} className="sheet-content">
        {name === 'document' && <DocumentTab room={room} />}
        {name === 'changes' && <ChangesTab room={room} onReview={onReview} />}
        {name === 'settings' && <RoomSettings room={room} />}
        {name === 'agents' && <AgentList room={room} agents={room.participants.filter(({ adapter }) => adapter !== 'human')} />}
      </div>
    </aside>
  );
}
