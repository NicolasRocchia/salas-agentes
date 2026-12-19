import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { calledByApplying } from '../shared/recipients.ts';
import { MAX_COMMIT_CHARS, type PendingChanges, type Room } from '../shared/types.ts';
import { readCommitDrafts, writeCommitDrafts, type CommitDraft, type CommitDrafts } from './draft.ts';
import { countFiles, describeEffect, describeNews, laterProposal, type Stop } from './review.ts';
import { useSettledClicks } from './useSettledClicks.ts';

interface ReviewFootProps {
  room: Room;
  shown: boolean;
  view: PendingChanges;
  stop: Stop | null;
  busy: boolean;
  problem: string;
  onRefresh: () => void;
  onShowFile: (path: string) => void;
  onApply: () => void;
  onCommit: (message: string, head: string) => void;
  onDiscardAll: () => void;
}

export function ReviewFoot({ room, shown, view, stop, busy, problem, onRefresh, onShowFile, onApply, onCommit, onDiscardAll }: ReviewFootProps) {
  const { files, head, token } = view;
  const [committing, setCommitting] = useState(false);
  // Lleva el token: si los cambios se actualizan, hay que volver a confirmar.
  const [discarding, setDiscarding] = useState<string | null>(null);
  const mode = committing ? 'commit' : discarding === token ? 'discard' : 'actions';
  // Mientras la persona no escriba, el campo sigue a la propuesta del agente.
  const [{ draft, replaced }, setDrafts] = useState(() => readCommitDrafts(room.id));
  // La propuesta vale para una versión de los cambios: descartar un archivo la borra de la sala.
  const lastProposalRef = useRef(room.proposal);
  if (room.proposal) lastProposalRef.current = room.proposal;
  const proposal = lastProposalRef.current;
  const message = draft?.text ?? proposal?.message ?? '';
  const later = laterProposal(draft, room.proposal);
  const footRef = useRef<HTMLElement>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const ignoreUnsettled = useSettledClicks(buttonsRef, token);
  const { called } = calledByApplying(room);

  const showActions = () => {
    setCommitting(false);
    setDiscarding(null);
    // Un campo que quedó vacío no se guarda, y vuelve a seguir a la propuesta.
    setDrafts(readCommitDrafts(room.id));
  };
  useEffect(() => {
    if (!shown) showActions();
  }, [shown]);

  const goBack = () => {
    showActions();
    requestAnimationFrame(() => footRef.current?.querySelector<HTMLElement>(`[data-opens="${mode}"]`)?.focus());
  };
  const keep = (next: CommitDrafts) => {
    setDrafts(next);
    writeCommitDrafts(room.id, next);
  };
  const write = (text: string) => keep({ draft: { text, over: draft ? draft.over : (proposal?.message ?? null) }, replaced });
  const switchTo = (next: CommitDraft | null) => {
    keep({ draft: next, replaced: draft });
    document.getElementById('commit-message')?.focus();
  };
  // Si la persona ya había retocado esa propuesta, vuelve su versión.
  const takeLater = () => switchTo(replaced?.over === later?.message ? replaced : null);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || mode === 'actions') return;
    event.stopPropagation();
    goBack();
  };

  const canDiscard = stop === null || stop.kind === 'conflict';
  const stopped = stop && !(mode === 'discard' && canDiscard) && (
    <StopText stop={stop} left={files.length} onRefresh={onRefresh} onShowFile={onShowFile} />
  );
  const whyNotCommit = room.blind
    ? 'Con una ronda a ciegas abierta no se commitea.'
    : head === null
      ? 'No pude leer el repo con Git, así que desde acá no se puede commitear.'
      : null;

  return (
    <footer ref={footRef} className="review-foot" onKeyDown={onKeyDown}>
      {mode === 'commit' && (
        <>
          <label htmlFor="commit-message">
            {draft !== null || !proposal
              ? 'Mensaje de commit'
              : room.proposal
                ? `Mensaje de commit que propuso ${proposal.by}`
                : `Mensaje de commit que propuso ${proposal.by} antes del último cambio: revisalo`}
          </label>
          <textarea
            id="commit-message"
            className="mono"
            rows={2}
            autoFocus
            maxLength={MAX_COMMIT_CHARS}
            value={message}
            readOnly={busy}
            onChange={(event) => write(event.target.value)}
          />
          {later && (
            <p>
              {later.by} propuso otro mensaje: “{later.message.split('\n')[0]}”.{' '}
              <button className="small" disabled={busy} onClick={takeLater}>Usar ese</button>
            </p>
          )}
          {!later && replaced && (
            <p><button className="small" disabled={busy} onClick={() => switchTo(replaced)}>Volver a mi mensaje</button></p>
          )}
        </>
      )}
      <p role="status" className={stopped || mode === 'discard' ? undefined : 'muted'}>
        {mode === 'discard' && <strong>¿Descartar los cambios de {countFiles(files.length)}? No se puede deshacer. </strong>}
        {stopped ||
          (mode === 'actions'
            ? `${describeEffect(files)}, sin commitear${called && !room.paused ? `, y le avisa a ${called.name}` : ''}. Si un programa vigila la carpeta, ejecuta el código nuevo enseguida.`
            : mode === 'commit' && (whyNotCommit ?? `${describeEffect(files)} y suma un commit con eso en tu rama actual, con tu usuario de Git y sin push. Corren los hooks del repo, que pueden ejecutar código de estos mismos cambios, y la app no responde hasta que terminan. Si el commit falla, los cambios quedan aplicados y el motivo aparece en el chat.`))}
      </p>
      {problem && <p className="error" role="alert">{problem}</p>}
      <div ref={buttonsRef} className="review-buttons" onClickCapture={ignoreUnsettled}>
        {mode === 'actions' && (
          <>
            <button className="primary approve" disabled={busy || stop !== null} onClick={onApply}>Aplicar a mi carpeta</button>
            <button className="secondary" data-opens="commit" disabled={busy} onClick={() => setCommitting(true)}>Aplicar y commitear…</button>
            <button className="plain danger" data-opens="discard" disabled={busy || !canDiscard} onClick={() => setDiscarding(token)}>
              Descartar todo
            </button>
          </>
        )}
        {mode === 'commit' && (
          <button
            className="primary approve"
            disabled={busy || stop !== null || whyNotCommit !== null || message.trim() === ''}
            onClick={() => head !== null && onCommit(message, head)}
          >
            Aplicar y commitear
          </button>
        )}
        {mode === 'discard' && (
          <button className="secondary danger" disabled={busy || !canDiscard} onClick={onDiscardAll}>
            Descartar {countFiles(files.length)}
          </button>
        )}
        {mode !== 'actions' && <button className="secondary" autoFocus={mode === 'discard'} onClick={goBack}>Volver</button>}
      </div>
    </footer>
  );
}

interface StopTextProps {
  stop: Stop;
  left: number;
  onRefresh: () => void;
  onShowFile: (path: string) => void;
}

function StopText({ stop, left, onRefresh, onShowFile }: StopTextProps) {
  if (stop.kind === 'turn') return `${stop.name} está en su turno. Vas a poder aplicar cuando termine.`;
  if (stop.kind === 'news') {
    const { news } = stop;
    if (news.removed.length === left && news.added.length === 0) {
      return <>Estos cambios ya se aplicaron o se descartaron. <button className="small" onClick={onRefresh}>Cerrar</button></>;
    }
    const summary = describeNews(news);
    return summary ? (
      <>Los cambios se modificaron mientras los revisabas. <button className="small" onClick={onRefresh}>Ver los nuevos ({summary})</button></>
    ) : (
      <>Tu repo cambió mientras revisabas. <button className="small" onClick={onRefresh}>Actualizar</button></>
    );
  }
  const [first] = stop.paths;
  const only = stop.paths.length === 1;
  return (
    <>
      {only ? 'Hay un conflicto en ' : `Hay conflictos en ${stop.paths.length} archivos. El primero es `}
      <button className="text-link mono" onClick={() => onShowFile(first!)}>{first}</button>. Para aplicar el resto,{' '}
      {only ? 'descartalo y pedile al agente que lo rehaga' : 'descartalos y pedile al agente que los rehaga'} sobre tu versión.
    </>
  );
}
