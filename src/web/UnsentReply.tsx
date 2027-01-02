import type { Room } from '../shared/types.ts';
import { CopyButton } from './CopyButton.tsx';
import { discardReply, replyAndClose, useReply } from './replies.ts';
import { shown } from './useProblem.ts';
import { useTexts } from './useTexts.ts';

interface UnsentReplyProps {
  room: Pick<Room, 'id' | 'name' | 'participants'>;
  seq: number;
  text: string;
}

export function UnsentReply({ room, seq, text }: UnsentReplyProps) {
  const texts = useTexts();
  const { inbox: t, composer } = texts;
  const { busy, unconfirmed, problem } = useReply(room.id, seq);
  const said = shown(texts, problem);
  if (busy && !unconfirmed) return null;
  return (
    <section className="unsent-reply">
      <p className="muted">{room.name} · {unconfirmed ? composer.unconfirmed : t.unsentTo}</p>
      <p><bdi>{text}</bdi></p>
      {said && <p className="error" role="alert">{said}</p>}
      <div className="turn-actions">
        {unconfirmed && (
          // Repite el envío guardado, que ya lleva su destinatario.
          <button className="small" aria-disabled={busy} onClick={() => replyAndClose(room, { seq, agentId: '' }, text)}>{composer.resend}</button>
        )}
        <CopyButton small text={text} label={t.copyAnswer} />
        <button className="plain" aria-disabled={busy} onClick={() => !busy && discardReply(room.id, seq)}>{t.discardAnswer}</button>
      </div>
    </section>
  );
}
