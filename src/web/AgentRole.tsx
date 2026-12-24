import { useState, type FormEvent } from 'react';
import { MAX_ROLE_CHARS, type Participant } from '../shared/types.ts';
import { setRole } from './api.ts';
import { Dialog } from './Dialog.tsx';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

const PRESETS = [
  { id: 'proposes', role: 'Proponé soluciones concretas, con sus ventajas y riesgos. La decisión final es de la persona.' },
  {
    id: 'reviews',
    role: 'Revisá lo que proponen los demás: buscá errores, supuestos falsos y casos que falten. Si algo está bien, decilo sin inventar objeciones.',
  },
] as const;

interface AgentRoleProps {
  roomId: string;
  agent: Participant;
  onClose: () => void;
}

export function AgentRole({ roomId, agent, onClose }: AgentRoleProps) {
  const [role, setDraft] = useState(agent.role ?? '');
  const { busy, problem, run } = useAction();
  const { agents, agentRole: t, actions } = useTexts();

  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await setRole(roomId, agent.id, role.trim() || null);
      onClose();
    });
  };

  return (
    <Dialog titleId="role-title" onClose={onClose}>
      <form className="dialog-form" onSubmit={save}>
        <h2 id="role-title">{agents.roleOf({ name: agent.name })}</h2>
        <p className="muted">{t.help}</p>
        <div className="row">
          {PRESETS.map(({ id, role: preset }) => (
            <button key={id} type="button" className="small" onClick={() => setDraft(preset)}>{t.presets[id]}</button>
          ))}
        </div>
        <label htmlFor="role-text">{t.label}</label>
        <textarea
          id="role-text"
          className="role-text"
          data-initial-focus
          rows={5}
          maxLength={MAX_ROLE_CHARS}
          value={role}
          onChange={(event) => setDraft(event.target.value)}
        />
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="row">
          <button type="submit" className="primary" disabled={busy}>{actions.save}</button>
          <button type="button" className="secondary" onClick={onClose}>{actions.cancel}</button>
        </div>
      </form>
    </Dialog>
  );
}
