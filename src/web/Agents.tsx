import { useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Participant, Room } from '../shared/types.ts';
import { AddAgentDialog } from './AddAgent.tsx';
import { AgentRole } from './AgentRole.tsx';
import { chipOf, describeAgent, describeCount, describeNames, describeRemoval, isMissing } from './agentState.ts';
import { removeAgent, setMuted } from './api.ts';
import { comeBackText } from './comeBackText.ts';
import { CopyButton } from './CopyButton.tsx';
import { Dot } from './Glyph.tsx';
import { useAction } from './useAction.ts';
import { useNow } from './useNow.ts';
import { useSettledClicks } from './useSettledClicks.ts';
import { useTexts } from './useTexts.ts';

const LIST_ID = 'room-agents';
const MAX_UNCOUNTED = 3;

export function Agents({ room, agents }: { room: Room; agents: Participant[] }) {
  const [addingFrom, setAddingFrom] = useState<'header' | 'list' | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const ignoreUnsettled = useSettledClicks(listRef);
  const now = useNow();
  const t = useTexts().agents;
  const counted = agents.length > MAX_UNCOUNTED;
  const names = counted ? describeCount(room, agents, now) : describeNames(room, agents, now);
  // Con más de tres no entran: queda el texto, que dice cuántos son y quién falta.
  const chips = counted ? [] : agents.map((agent) => ({ agent, ...chipOf(room, agent, now) }));
  const states = chips.map(({ agent, tag }) => (tag ? t.withState({ name: agent.name, state: tag }) : agent.name));
  const editing = agents.find(({ id }) => id === editingId);
  if (editingId && !editing) setEditingId(null);
  if (removingId && !agents.some(({ id }) => id === removingId)) setRemovingId(null);

  const keepAgent = () => {
    const row = listRef.current?.children[agents.findIndex(({ id }) => id === removingId)];
    setRemovingId(null);
    requestAnimationFrame(() => row?.querySelector<HTMLElement>('.danger')?.focus());
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || !removingId || (event.target as Element).closest('dialog')) return;
    event.preventDefault();
    keepAgent();
  };

  const addDialog = <AddAgentDialog room={room} onClose={() => setAddingFrom(null)} />;

  return (
    <>
      {agents.length > 0 && (
        <div className="chat-agents">
          <button
            className={chips.length > 0 ? 'agents-button with-chips' : 'agents-button'}
            aria-label={counted ? names : t.label({ count: states.length, states })}
            title={t.open}
            popoverTarget={LIST_ID}
          >
            {chips.length > 0 && (
              <span className="agent-chips" aria-hidden="true">
                {chips.map(({ agent, tag, dot }) => (
                  <span key={agent.id} className="agent-chip">
                    <Dot state={dot} color={agent.color} />
                    <b style={{ color: agent.color ?? undefined }}>{agent.name}</b>
                    {tag && <small>{tag}</small>}
                  </span>
                ))}
              </span>
            )}
            <span className="agents-names">{names}</span>
            <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M1.5 3.5 5 7l3.5-3.5" />
            </svg>
          </button>
          {!room.archived && (
            <button className="agents-add" aria-haspopup="dialog" aria-label={t.add} title={t.add} onClick={() => setAddingFrom('header')}>
              <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4">
                <path d="M6 1.5v9M1.5 6h9" />
              </svg>
            </button>
          )}
        </div>
      )}
      {addingFrom === 'header' && addDialog}
      <div
        ref={popoverRef}
        id={LIST_ID}
        className="agents"
        popover="auto"
        role="group"
        aria-label={t.list}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onToggle={({ newState }) => newState === 'closed' && setRemovingId(null)}
      >
        <ul ref={listRef} onClickCapture={ignoreUnsettled}>
          {agents.map((agent) => (
            <AgentRow
              key={agent.id}
              room={room}
              agent={agent}
              now={now}
              removing={agent.id === removingId}
              onRemove={() => setRemovingId(agent.id)}
              onKeep={keepAgent}
              onRole={() => setEditingId(agent.id)}
              onRemoved={() => popoverRef.current?.focus()}
            />
          ))}
        </ul>
        {!room.archived && <button className="plain" onClick={() => setAddingFrom('list')}>{t.add}</button>}
        {editing && <AgentRole roomId={room.id} agent={editing} onClose={() => setEditingId(null)} />}
        {/* Un diálogo abierto desde afuera de la lista la cerraría, y al volver se perdería el lugar. */}
        {addingFrom === 'list' && addDialog}
      </div>
    </>
  );
}

interface AgentRowProps {
  room: Room;
  agent: Participant;
  now: number;
  removing: boolean;
  onRemove: () => void;
  onKeep: () => void;
  onRole: () => void;
  onRemoved: () => void;
}

function AgentRow({ room, agent, now, removing, onRemove, onKeep, onRole, onRemoved }: AgentRowProps) {
  const { busy, problem, run } = useAction();
  const questionId = useId();
  const t = useTexts().agents;
  const { name } = agent;
  const canComeBack = !agent.guest && isMissing(room, agent, now);

  return (
    <li>
      <strong style={{ color: agent.color ?? undefined }}>{name}</strong>
      {removing ? (
        <span id={questionId} className="removing"><strong>{t.removeQuestion({ name })}</strong> {describeRemoval(room, agent)}</span>
      ) : (
        <span>
          {describeAgent(room, agent, now)}
          {canComeBack && (
            <CopyButton plain text={comeBackText(room, name)} label={t.comeBack} name={t.comeBackOf({ name })} done={t.comeBackCopied} />
          )}
        </span>
      )}
      <div className="agent-actions">
        {removing && (
          <>
            <button
              className="plain danger"
              disabled={busy}
              aria-label={t.confirmRemoveOf({ name })}
              aria-describedby={questionId}
              onClick={() =>
                run(async () => {
                  await removeAgent(room.id, agent.id);
                  onRemoved();
                })
              }
            >
              {t.confirmRemove}
            </button>
            <button className="plain" autoFocus aria-describedby={questionId} onClick={onKeep}>{t.keep}</button>
          </>
        )}
        {!removing && !room.archived && (
          <>
            <button
              className="plain"
              disabled={busy}
              aria-label={agent.muted ? t.unmuteOf({ name }) : t.muteOf({ name })}
              onClick={() => run(() => setMuted(room.id, agent.id, !agent.muted))}
            >
              {agent.muted ? t.unmute : t.mute}
            </button>
            <button className="plain" aria-label={t.roleOf({ name })} onClick={onRole}>{t.role}</button>
            <button className="plain danger calm" disabled={busy} aria-label={t.removeOf({ name })} onClick={onRemove}>
              {t.remove}
            </button>
          </>
        )}
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </li>
  );
}
