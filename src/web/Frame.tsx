import type { Texts } from '../shared/texts/index.ts';
import { combo, GO_TO_KEY, NEXT_WAITING_KEY, SIDES_KEY } from './shortcuts.ts';
import { useTexts } from './useTexts.ts';

export type ReviewSide = 'files' | 'chat';

interface SideButtonProps {
  open: boolean;
  onToggle: () => void;
}

function Alert({ urgent, label }: { urgent: boolean; label: string }) {
  return <span className={urgent ? 'side-alert your-turn-mark' : 'side-alert'} role="img" aria-label={label}> ●</span>;
}

export function SidebarButton({ open, alert, onToggle }: SideButtonProps & { alert: keyof Texts['frame']['elsewhere'] | null }) {
  const { frame: t, keys, rooms } = useTexts();
  const shortcuts = { toggle: combo(keys.ctrl, SIDES_KEY), goTo: combo(keys.ctrl, GO_TO_KEY), next: combo(keys.ctrl, NEXT_WAITING_KEY) };
  return (
    <button className="plain" aria-expanded={open} aria-controls="room-list" title={t.showRooms(shortcuts)} onClick={onToggle}>
      {rooms.title}{alert && <Alert urgent={alert === 'needs'} label={t.elsewhere[alert]} />}
    </button>
  );
}

export function PanelButton({ open, onToggle }: SideButtonProps) {
  const { frame: t, keys } = useTexts();
  return (
    <button className="plain" aria-expanded={open} aria-controls="room-panel" title={t.showPanel({ toggle: combo(keys.ctrl, keys.alt, SIDES_KEY) })} onClick={onToggle}>
      {t.panel}
    </button>
  );
}

interface ReviewViewsProps {
  side: ReviewSide;
  alert: keyof Texts['frame']['chatAlert'] | null;
  onPick: (side: ReviewSide) => void;
}

export function ReviewViews({ side, alert, onPick }: ReviewViewsProps) {
  const t = useTexts().frame;
  return (
    <div className="review-views" role="group" aria-label={t.views}>
      <button aria-pressed={side === 'files'} onClick={() => onPick('files')}>{t.files}</button>
      <button aria-pressed={side === 'chat'} onClick={() => onPick('chat')}>
        {t.chat}{alert && <Alert urgent={alert === 'pending'} label={t.chatAlert[alert]} />}
      </button>
    </div>
  );
}

export function Offline({ loaded }: { loaded: boolean }) {
  const t = useTexts().frame;
  return <div className="offline" role="status">{loaded ? t.offline : t.connecting}</div>;
}
