import { useState, type KeyboardEvent } from 'react';
import { ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import type { Participant, Room } from '../shared/types.ts';
import { AddAgent } from './AddAgent.tsx';
import { AgentRole } from './AgentRole.tsx';
import { cutTurn, removeAgent, setMuted } from './api.ts';
import { ChangesTab } from './ChangesTab.tsx';
import { Elapsed } from './Elapsed.tsx';
import { DocumentTab } from './DocumentTab.tsx';
import type { PanelTab } from './panelTab.ts';
import { PendingTab } from './PendingTab.tsx';
import { describePresence } from './presence.ts';
import { useAction } from './useAction.ts';
import { useNow } from './useNow.ts';
import { pendingKeys, yourTurnOf } from './yourTurn.ts';

const TABS: Record<PanelTab, string> = { pending: 'Te toca', agents: 'Agentes', document: 'Documento', changes: 'Cambios' };

interface RoomPanelProps {
  room: Room;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  open: boolean;
  className: string;
  onClose: () => void;
  onAnswer: (name: string) => void;
  onShowMessage: (seq: number) => void;
}

export function RoomPanel({ room, tab: wantedTab, onTab, open, className, onClose, onAnswer, onShowMessage }: RoomPanelProps) {
  const tabs = (Object.keys(TABS) as PanelTab[]).filter(
    (id) => id !== 'changes' || room.editor !== null || room.pendingChanges > 0,
  );
  const tab = tabs.includes(wantedTab) ? wantedTab : 'agents';
  const waiting = pendingKeys(yourTurnOf(room)).length;
  const goTo = (next: PanelTab) => {
    onTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  const onTabKey = (event: KeyboardEvent) => {
    const at = tabs.indexOf(tab);
    const target = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    goTo(tabs.at(target % tabs.length)!);
  };
  return (
    <aside id="room-panel" className={`panel${className}`} aria-label="Te toca, agentes, documento y cambios">
      <div className="tabs">
        <div className="tab-list" role="tablist" aria-label="Panel de la sala" onKeyDown={onTabKey}>
          {tabs.map((id) => (
            <button
              key={id}
              id={`tab-${id}`}
              role="tab"
              tabIndex={tab === id ? undefined : -1}
              aria-selected={tab === id}
              aria-controls="panel-content"
              onClick={() => onTab(id)}
            >
              {TABS[id]}{id === 'pending' && waiting > 0 && <span className="tab-count"> {waiting}</span>}
            </button>
          ))}
        </div>
        <button className="small" title="Ocultar el panel (Ctrl+Alt+B)" onClick={onClose}>Cerrar</button>
      </div>
      <div id="panel-content" className="panel-content" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'pending' && open && (
          <PendingTab room={room} onAnswer={onAnswer} onShowMessage={onShowMessage} onShowChanges={() => goTo('changes')} />
        )}
        {tab === 'agents' && <AgentsTab room={room} />}
        {tab === 'document' && <DocumentTab room={room} />}
        {tab === 'changes' && <ChangesTab room={room} />}
      </div>
    </aside>
  );
}

function AgentsTab({ room }: { room: Room }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const agents = room.participants.filter((participant) => participant.adapter !== 'human');
  return (
    <>
      {agents.length === 0 && <p className="muted">Todavía no hay agentes en esta sala.</p>}
      <ul className="agent-list">
        {agents.map((agent) => (
          <AgentCard
            key={agent.id}
            room={room}
            agent={agent}
            open={openId === agent.id}
            onToggle={() => setOpenId(openId === agent.id ? null : agent.id)}
          />
        ))}
      </ul>
      <AddAgent room={room} />
    </>
  );
}

interface AgentCardProps {
  room: Room;
  agent: Participant;
  open: boolean;
  onToggle: () => void;
}

function AgentCard({ room, agent, open, onToggle }: AgentCardProps) {
  const [editingRole, setEditingRole] = useState(false);
  const { busy, problem, run } = useAction();
  const turn = room.turn?.agentId === agent.id ? room.turn : null;
  const info = ADAPTERS[agent.adapter as AdapterId];
  const position = room.queue.indexOf(agent.id);
  const idle = room.rules.responders === 'all' ? 'En espera' : 'Esperando mención';
  const waiting = position === 0 ? 'Sigue' : position > 0 ? 'En cola' : idle;

  return (
    <li className="agent">
      <button className="agent-row" aria-expanded={open} aria-controls={`agent-detail-${agent.id}`} onClick={onToggle}>
        <span className="agent-dot" style={{ background: agent.color ?? 'var(--muted)' }} />
        <span className="agent-name" style={{ color: agent.color ?? undefined }}>{agent.name}</span>
        <span className="muted">{!turn && (info ? info.label : 'Externo')} {open ? '▾' : '▸'}</span>
        <span className={turn ? 'agent-state agent-line' : 'muted agent-line'}>
          {turn ? <>Pensando · <Elapsed since={turn.startedAt} /></> : agent.muted ? 'En silencio' : info ? waiting : <Presence agent={agent} />}
          {room.editor === agent.id && ' · Edita el repo'}
        </span>
      </button>
      {turn && (
        <button className="small" disabled={busy} onClick={() => run(() => cutTurn(room.id, turn.id))}>
          Cortar turno
        </button>
      )}
      {open && (
        <div id={`agent-detail-${agent.id}`} className="agent-detail">
          {agent.role && <p className="agent-role muted">{agent.role}</p>}
          <div className="agent-actions">
            <button
              className="small"
              disabled={busy}
              aria-label={`${agent.muted ? 'Dejar hablar a' : 'Silenciar a'} ${agent.name}`}
              onClick={() => run(() => setMuted(room.id, agent.id, !agent.muted))}
            >
              {agent.muted ? 'Dejar hablar' : 'Silenciar'}
            </button>
            <button className="small" aria-label={`Rol de ${agent.name}`} onClick={() => setEditingRole(true)}>Rol</button>
            <button
              className="small"
              disabled={busy}
              aria-label={`Quitar a ${agent.name}`}
              title={
                info
                  ? 'Lo saca de la sala y corta su turno. Si lo volvés a agregar, empieza una conversación nueva.'
                  : 'Lo saca de la sala. Puede volver a entrar: para frenarlo, silencialo.'
              }
              onClick={() => run(() => removeAgent(room.id, agent.id))}
            >
              Quitar
            </button>
          </div>
        </div>
      )}
      {editingRole && <AgentRole roomId={room.id} agent={agent} onClose={() => setEditingRole(false)} />}
      {problem && <p className="error" role="alert">{problem}</p>}
    </li>
  );
}

function Presence({ agent: { presence } }: { agent: Participant }) {
  const now = useNow();
  return presence ? describePresence(presence, now) : 'Sin escuchar';
}
