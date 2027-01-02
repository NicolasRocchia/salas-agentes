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

const MAX_UNCOUNTED = 3;

interface AgentsButtonProps {
  room: Room;
  agents: Participant[];
  expanded: boolean;
  // null mientras la hoja de los agentes no se puede abrir.
  onOpen: (() => void) | null;
}

export function AgentsButton({ room, agents, expanded, onOpen }: AgentsButtonProps) {
  const now = useNow();
  const t = useTexts().agents;
  if (agents.length === 0) return null;
  const counted = agents.length > MAX_UNCOUNTED;
  const names = counted ? describeCount(room, agents, now) : describeNames(room, agents, now);
  // Con más de tres no entran: queda el texto, que dice cuántos son y quién falta.
  const chips = counted ? [] : agents.map((agent) => ({ agent, ...chipOf(room, agent, now) }));
  const states = chips.map(({ agent, tag }) => (tag ? t.withState({ name: agent.name, state: tag }) : agent.name));
  return (
    <div className="chat-agents">
      <button
        className={chips.length > 0 ? 'agents-button with-chips' : 'agents-button'}
        aria-label={counted ? names : t.label({ count: states.length, states })}
        title={onOpen ? t.open : undefined}
        aria-expanded={expanded}
        aria-controls="room-sheet"
        data-sheet="agents"
        disabled={onOpen === null}
        onClick={onOpen ?? undefined}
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
      </button>
    </div>
  );
}

export function AgentList({ room, agents }: { room: Room; agents: Participant[] }) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const ignoreUnsettled = useSettledClicks(listRef);
  const now = useNow();
  const t = useTexts().agents;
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
    event.stopPropagation();
    keepAgent();
  };

  return (
    <div ref={boxRef} className="agents" role="group" aria-label={t.list} tabIndex={-1} onKeyDown={onKeyDown}>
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
            onRemoved={() => boxRef.current?.focus()}
          />
        ))}
      </ul>
      {!room.archived && <button className="secondary" onClick={() => setAdding(true)}>{t.add}</button>}
      {editing && <AgentRole roomId={room.id} agent={editing} onClose={() => setEditingId(null)} />}
      {adding && <AddAgentDialog room={room} onClose={() => setAdding(false)} />}
    </div>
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
      {agent.role && !removing && <p className="agent-role">{agent.role}</p>}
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
