import { useLayoutEffect, useRef } from 'react';
import type { Room } from '../shared/types.ts';
import { ChangeCard, type OpenChanges } from './ChangeCard.tsx';
import { focusFirst, ROOM_START } from './focus.ts';
import { RunRequest } from './RunRequest.tsx';
import { TurnCard } from './TurnCard.tsx';
import { useCommitGuard } from './useCommitGuard.tsx';
import { useNow } from './useNow.ts';
import { useTexts } from './useTexts.ts';
import { describeFiles, FILES_KEY, yourTurnOf } from './yourTurn.ts';

interface RoomTurnProps {
  room: Room;
  // Con los archivos a la vista no hace falta su tarjeta.
  reviewing: boolean;
  covered: boolean;
  onReview: (fromRun: string | null, options: Parameters<OpenChanges>[0]) => void;
  onAsk: (name: string, path: string) => void;
}

export function RoomTurn({ room, reviewing, covered, onReview, onAsk }: RoomTurnProps) {
  const { inbox, yourTurn } = useTexts();
  const listRef = useRef<HTMLDivElement>(null);
  // Lo que cambió con la charla tapada recién se ve al volver.
  const { guard, ignored } = useCommitGuard(listRef, `${covered} ${reviewing}`);
  const pending = yourTurnOf(room, useNow());
  const { run, files } = pending;
  // Se mira antes de que React quite la tarjeta: después, el foco ya se perdió.
  const hadFocus = listRef.current?.contains(document.activeElement) === true;
  useLayoutEffect(() => {
    if (hadFocus && document.activeElement === document.body) focusFirst(['.room-turn .turn-card', ROOM_START]);
  });
  return (
    <div className="room-turn">
      <div ref={listRef} className="turn-cards" onClickCapture={guard}>
        {run && (
          <TurnCard key={run.id} turn={run.id} title={yourTurn.run({ name: run.requesterName })}>
            <RunRequest room={room} run={run} onReview={() => onReview(run.id, { commit: false })} />
          </TurnCard>
        )}
        {files > 0 && !reviewing && (
          <TurnCard key={FILES_KEY} turn={FILES_KEY} title={describeFiles(pending)}>
            <ChangeCard room={room} onReview={(options) => onReview(null, options)} onAsk={onAsk} />
          </TurnCard>
        )}
      </div>
      <p className="muted" role="status">{ignored?.isConnected && inbox.ignored}</p>
    </div>
  );
}
