import { useState, type FormEvent } from 'react';
import { MAX_ROLE_CHARS, type Participant } from '../shared/types.ts';
import { setRole } from './api.ts';
import { Dialog } from './Dialog.tsx';
import { useAction } from './useAction.ts';

const PRESETS = {
  Propone: 'Proponé soluciones concretas, con sus ventajas y riesgos. La decisión final es de la persona.',
  Revisa:
    'Revisá lo que proponen los demás: buscá errores, supuestos falsos y casos que falten. Si algo está bien, decilo sin inventar objeciones.',
};

interface AgentRoleProps {
  roomId: string;
  agent: Participant;
  onClose: () => void;
}

export function AgentRole({ roomId, agent, onClose }: AgentRoleProps) {
  const [role, setDraft] = useState(agent.role ?? '');
  const { busy, problem, run } = useAction();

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
        <h2 id="role-title">Rol de {agent.name}</h2>
        <p className="muted">Vale solo en esta sala, desde su próximo turno. No cambia quién responde ni en qué orden.</p>
        <div className="row">
          {Object.entries(PRESETS).map(([name, text]) => (
            <button key={name} type="button" className="small" onClick={() => setDraft(text)}>{name}</button>
          ))}
        </div>
        <label htmlFor="role-text">Qué tiene que hacer. Vacío, queda sin rol.</label>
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
          <button type="submit" className="primary" disabled={busy}>Guardar</button>
          <button type="button" className="secondary" onClick={onClose}>Cancelar</button>
        </div>
      </form>
    </Dialog>
  );
}
