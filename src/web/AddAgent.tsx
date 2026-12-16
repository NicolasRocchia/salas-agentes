import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ADAPTER_IDS, ADAPTERS, modelsOf, type AdapterId } from '../shared/adapters.ts';
import type { Room } from '../shared/types.ts';
import { addAgent } from './api.ts';

const firstModel = (adapter: AdapterId) => Object.keys(modelsOf(adapter))[0]!;

function suggestName(room: Room, adapter: AdapterId): string {
  const { agentName } = ADAPTERS[adapter];
  return room.participants.some((participant) => participant.name === agentName) ? '' : agentName;
}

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
  const [adapter, setAdapter] = useState<AdapterId>('claude-code');
  const [name, setName] = useState(() => suggestName(room, adapter));
  const [model, setModel] = useState(() => firstModel(adapter));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const changeAdapter = (next: AdapterId) => {
    if (name === suggestName(room, adapter)) setName(suggestName(room, next));
    setAdapter(next);
    setModel(firstModel(next));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setProblem('');
    try {
      await addAgent(room.id, { name, adapter, model });
      onDone();
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  };

  return (
    <form className="dialog-form" onSubmit={submit}>
      <h2 id="add-agent-title">Sumar un agente</h2>
      <p className="muted">
        La app lo despierta cuando lo mencionás con @. Si ya existe uno con ese nombre, se suma a esta sala con el
        modelo que elijas.
      </p>
      <label htmlFor="agent-adapter">Tipo</label>
      <select
        id="agent-adapter"
        value={adapter}
        onChange={(event) => changeAdapter(event.target.value as AdapterId)}
      >
        {ADAPTER_IDS.map((id) => <option key={id} value={id}>{ADAPTERS[id].label}</option>)}
      </select>
      <label htmlFor="agent-name">Nombre, sin espacios</label>
      <input id="agent-name" maxLength={32} value={name} onChange={(event) => setName(event.target.value)} />
      <label htmlFor="agent-model">Modelo</label>
      <select id="agent-model" value={model} onChange={(event) => setModel(event.target.value)}>
        {Object.entries(modelsOf(adapter)).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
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
