import type { Room } from '../shared/types.ts';
import { answerRun, cutTurn, resumeRoom, setRules } from './api.ts';
import { isSecondClick } from './clicks.ts';
import { Command } from './Command.tsx';
import { Elapsed } from './Elapsed.tsx';
import { Dot } from './Glyph.tsx';
import { describeStatus, describeStep, heldActions, type HeldAction } from './statusText.ts';
import { useAction } from './useAction.ts';

export function StatusLine({ room }: { room: Room }) {
  const { turn, run, participants } = room;
  const agent = participants.find(({ id }) => id === turn?.agentId);
  const text = describeStatus(room);
  const step = turn?.step && describeStep(turn.step);
  return (
    <>
      {run?.state === 'running' && (
        <div className="now">
          <div className="now-text">
            <p>Corriendo <Command text={run.command} />, <Elapsed since={run.startedAt!} />.</p>
            <Cut key={run.id} label="Cortar" onCut={() => answerRun(room.id, run.id, 'cut')} />
          </div>
        </div>
      )}
      {turn && (
        <div className="now">
          <strong style={{ color: agent?.color ?? undefined }}>{agent?.name}</strong>
          <div className="now-text">
            <p>
              <Dot state="thinking" color={agent?.color ?? null} />
              está pensando, <Elapsed since={turn.startedAt} />.{' '}
              {/* Cambia con cada herramienta: anunciarlo taparía la charla en un lector de pantalla. */}
              {step && (
                <span aria-live="off">
                  Lo último: <span className="step">{step.did}{step.target && <> <bdi className="mono">{step.target}</bdi></>}</span>.{' '}
                </span>
              )}
              {text}
            </p>
            <Cut key={turn.id} label="Cortar turno" onCut={() => cutTurn(room.id, turn.id)} />
          </div>
        </div>
      )}
      {!turn && text && <Held room={room} text={text} />}
    </>
  );
}

function describeAction(action: HeldAction, { rules, roundMessages }: Room): { label: string; title: string } {
  if (action.kind === 'resume') return { label: 'Reanudar', title: 'Quita la pausa' };
  if (action.kind === 'unlimited') {
    return { label: 'Quitar el tope', title: 'Deja la sala sin tope: los agentes siguen hasta que pauses o detengas. Se vuelve a poner en Ajustes.' };
  }
  const { maxAgentMessagesPerRound: next } = action.rules;
  return {
    label: `Seguir ${action.count} más`,
    title: `Sube el tope de esta sala de ${rules.maxAgentMessagesPerRound} a ${next} mensajes por ronda${roundMessages > rules.maxAgentMessagesPerRound ? `, porque ya van ${roundMessages}` : ''}. Queda así para las próximas: se cambia en Ajustes.`,
  };
}

function Held({ room, text }: { room: Room; text: string }) {
  const { busy, problem, run } = useAction();
  const actions = heldActions(room);
  const act = (action: HeldAction) => run(() => (action.kind === 'resume' ? resumeRoom(room.id) : setRules(room.id, action.rules)));
  return (
    <div className="now held">
      <div className="now-text">
        <p>{text}</p>
        {actions.length > 0 && (
          <div className="held-actions">
            {actions.map((action) => {
              const { label, title } = describeAction(action, room);
              return (
                <button key={action.kind} className="small" disabled={busy} title={title} onClick={(event) => !isSecondClick(event) && act(action)}>
                  {label}
                </button>
              );
            })}
          </div>
        )}
        {problem && <p className="error" role="alert">{problem}</p>}
      </div>
    </div>
  );
}

function Cut({ label, onCut }: { label: string; onCut: () => Promise<unknown> }) {
  const { busy, problem, run } = useAction();
  return (
    <>
      <button className="plain" disabled={busy} onClick={(event) => !isSecondClick(event) && run(onCut)}>{label}</button>
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  );
}
