import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CLAUDE_MODELS, type ClaudeModel } from '../shared/models.ts';
import type { Room } from '../shared/types.ts';
import { addAgent } from './api.ts';

const MODEL_LABELS: Record<ClaudeModel, string> = {
  sonnet: 'Sonnet',
  haiku: 'Haiku, más liviano',
  opus: 'Opus, más capaz',
};

export function AddAgent({ room }: { room: Room }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (open) dialogRef.current?.showModal();
  }, [open]);

  return (
    <>
      <button className="secondary" onClick={() => setOpen(true)}>Sumar agente</button>
      {open && (
        <dialog ref={dialogRef} className="dialog" aria-labelledby="add-agent-title" onClose={() => setOpen(false)}>
          <AddAgentForm room={room} onDone={() => setOpen(false)} />
        </dialog>
      )}
    </>
  );
}

function AddAgentForm({ room, onDone }: { room: Room; onDone: () => void }) {
  const [name, setName] = useState(() =>
    room.participants.some((participant) => participant.name === 'Claude') ? '' : 'Claude',
  );
  const [model, setModel] = useState<ClaudeModel>('sonnet');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setProblem('');
    try {
      await addAgent(room.id, { name, model });
      onDone();
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  };

  return (
    <form className="dialog-form" onSubmit={submit}>
      <h2 id="add-agent-title">Sumar un agente de Claude Code</h2>
      <p className="muted">
        La app lo despierta cuando lo mencionás con @. Si ya existe uno con ese nombre, se suma a esta sala con el
        modelo que elijas.
      </p>
      <label htmlFor="agent-name">Nombre, sin espacios</label>
      <input id="agent-name" autoFocus maxLength={32} value={name} onChange={(event) => setName(event.target.value)} />
      <label htmlFor="agent-model">Modelo</label>
      <select id="agent-model" value={model} onChange={(event) => setModel(event.target.value as ClaudeModel)}>
        {CLAUDE_MODELS.map((id) => <option key={id} value={id}>{MODEL_LABELS[id]}</option>)}
      </select>
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="row">
        <button type="submit" className="primary" disabled={!name.trim() || busy}>
          {busy ? 'Sumando…' : 'Sumar'}
        </button>
        <button type="button" className="secondary" onClick={onDone}>Cancelar</button>
      </div>
    </form>
  );
}
