import { Rich } from './Rich.tsx';
import { useTexts } from './useTexts.ts';

interface FoldedComposerProps {
  hasDraft: boolean;
  images: number;
  onOpen: () => void;
}

// Ocupa el lugar del campo mientras se busca en una ventana baja, y solo ahí: cuándo se ve lo decide styles.css.
export function FoldedComposer({ hasDraft, images, onOpen }: FoldedComposerProps) {
  const { chat, foldedComposer: t, keys } = useTexts();
  const kept = [hasDraft && chat.tabDraft, images > 0 && t.images({ count: images })].filter(Boolean).join(' · ');
  return (
    <button type="button" className="composer-folded" onClick={onOpen}>
      <span>{kept}</span>
      <span className="keys"><Rich parts={t.back.parts({ escape: <kbd>{keys.escape}</kbd> })} /></span>
    </button>
  );
}
