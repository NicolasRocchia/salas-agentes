import { useRef, useState } from 'react';
import type { Participant, Room } from '../shared/types.ts';
import { AddAgentDialog } from './AddAgent.tsx';
import { AgentRole } from './AgentRole.tsx';
import { describeAgent } from './agentState.ts';
import { removeAgent, setMuted } from './api.ts';
import { useAction } from './useAction.ts';
import { useNow } from './useNow.ts';
import { useSettledClicks } from './useSettledClicks.ts';

const LIST_ID = 'room-agents';
const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

export function Agents({ room, agents }: { room: Room; agents: Participant[] }) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const ignoreUnsettled = useSettledClicks(listRef);
  const now = useNow();
  const names = listFormat.format(agents.map(({ name }) => name));
  const editing = agents.find(({ id }) => id === editingId);
  if (editingId && !editing) setEditingId(null);

  return (
    <>
      {agents.length > 0 && (
        <button
          className="agents-button"
          aria-label={`Agentes: ${names}`}
          title="Ver cómo está cada agente, silenciarlo, cambiarle el rol o sumar otro"
          popoverTarget={LIST_ID}
        >
          <span>{names}</span>
          <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4">
            <path d="M1.5 3.5 5 7l3.5-3.5" />
          </svg>
        </button>
      )}
      <div ref={popoverRef} id={LIST_ID} className="agents" popover="auto" role="group" aria-label="Agentes de la sala" tabIndex={-1}>
        <ul ref={listRef} onClickCapture={ignoreUnsettled}>
          {agents.map((agent) => (
            <AgentRow
              key={agent.id}
              room={room}
              agent={agent}
              now={now}
              onRole={() => setEditingId(agent.id)}
              onRemoved={() => popoverRef.current?.focus()}
            />
          ))}
        </ul>
        <button className="plain" onClick={() => setAdding(true)}>Sumar agente</button>
        {editing && <AgentRole roomId={room.id} agent={editing} onClose={() => setEditingId(null)} />}
        {adding && <AddAgentDialog room={room} onClose={() => setAdding(false)} />}
      </div>
    </>
  );
}

interface AgentRowProps {
  room: Room;
  agent: Participant;
  now: number;
  onRole: () => void;
  onRemoved: () => void;
}

function AgentRow({ room, agent, now, onRole, onRemoved }: AgentRowProps) {
  const { busy, problem, run } = useAction();
  return (
    <li>
      <strong style={{ color: agent.color ?? undefined }}>{agent.name}</strong>
      <span>{describeAgent(room, agent, now)}</span>
      <div className="agent-actions">
        <button
          className="plain"
          disabled={busy}
          aria-label={`${agent.muted ? 'Dejar hablar a' : 'Silenciar a'} ${agent.name}`}
          onClick={() => run(() => setMuted(room.id, agent.id, !agent.muted))}
        >
          {agent.muted ? 'Dejar hablar' : 'Silenciar'}
        </button>
        <button className="plain" aria-label={`Rol de ${agent.name}`} onClick={onRole}>Rol</button>
        <button
          className="plain danger"
          disabled={busy}
          aria-label={`Quitar a ${agent.name}`}
          title={
            agent.adapter === 'external'
              ? 'Lo saca de la sala. Puede volver a entrar: para frenarlo, silencialo.'
              : 'Lo saca de la sala y corta su turno. Si lo volvés a agregar, empieza una conversación nueva.'
          }
          onClick={() =>
            run(async () => {
              await removeAgent(room.id, agent.id);
              onRemoved();
            })
          }
        >
          Quitar
        </button>
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </li>
  );
}
