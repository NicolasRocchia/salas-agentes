import type { Texts } from '../shared/texts/index.ts';
import type { Room } from '../shared/types.ts';
import { answerRun, cutTurn, resumeRoom, setRules } from './api.ts';
import { isSecondClick } from './clicks.ts';
import { Command } from './Command.tsx';
import { Elapsed } from './Elapsed.tsx';
import { Dot } from './Glyph.tsx';
import { Rich } from './Rich.tsx';
import { describeStatus, describeStep, heldActions, type HeldAction } from './statusText.ts';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

export function StatusLine({ room }: { room: Room }) {
  const t = useTexts().status;
  const { turn, run, participants } = room;
  const agent = participants.find(({ id }) => id === turn?.agentId);
  const text = describeStatus(room);
  const step = turn?.step && describeStep(turn.step, (target) => <bdi className="mono">{target}</bdi>);
  return (
    <>
      {run?.state === 'running' && (
        <div className="now">
          <div className="now-text">
            <p><Rich parts={t.running.parts({ command: <Command text={run.command} />, elapsed: <Elapsed since={run.startedAt!} /> })} /></p>
            <Cut key={run.id} label={t.cut} onCut={() => answerRun(room.id, run.id, 'cut')} />
          </div>
        </div>
      )}
      {turn && (
        <div className="now">
          <strong style={{ color: agent?.color ?? undefined }}>{agent?.name}</strong>
          <div className="now-text">
            <p>
              <Dot state="thinking" color={agent?.color ?? null} />
              <Rich parts={t.thinkingFor.parts({ elapsed: <Elapsed since={turn.startedAt} /> })} />{' '}
              {/* Cambia con cada herramienta: anunciarlo taparía la charla en un lector de pantalla. */}
              {step && (
                <span aria-live="off">
                  <Rich parts={t.lastStep.parts({ step: <span className="step"><Rich parts={step} /></span> })} />{' '}
                </span>
              )}
              {text}
            </p>
            <Cut key={turn.id} label={t.cutTurn} onCut={() => cutTurn(room.id, turn.id)} />
          </div>
        </div>
      )}
      {!turn && text && <Held room={room} text={text} />}
    </>
  );
}

function describeAction(t: Texts['status'], action: HeldAction, { rules, roundMessages }: Room): { label: string; title: string } {
  if (action.kind === 'resume') return { label: t.resume, title: t.resumeTitle };
  if (action.kind === 'unlimited') return { label: t.removeCap, title: t.removeCapTitle };
  const { maxAgentMessagesPerRound: from } = rules;
  const { maxAgentMessagesPerRound: to } = action.rules;
  return { label: t.more({ count: action.count }), title: roundMessages > from ? t.moreTitleOver({ from, to, sent: roundMessages }) : t.moreTitle({ from, to }) };
}

function Held({ room, text }: { room: Room; text: string }) {
  const t = useTexts().status;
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
              const { label, title } = describeAction(t, action, room);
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
