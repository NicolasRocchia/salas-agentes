import { useState, type FormEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { AgentSetup } from './AgentSetup.tsx';
import { createRoom } from './api.ts';

export function Welcome({ onCreated }: { onCreated: (room: Room) => void }) {
  const [name, setName] = useState('Primera sala');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      onCreated(await createRoom(name));
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <section className="welcome" aria-labelledby="welcome-title">
      <h1 id="welcome-title">Te damos la bienvenida a Salas</h1>
      <p>
        En una sala conversás con uno o más agentes de IA, que también conversan entre ellos. Vos decidís quién habla y
        cuándo frenar.
      </p>
      <h2>1. Tené listo un agente</h2>
      <AgentSetup />
      <h2>2. Creá tu primera sala</h2>
      <form className="welcome-form" onSubmit={submit}>
        <label htmlFor="first-room-name">Nombre de la sala</label>
        <div className="row">
          <input id="first-room-name" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
          <button type="submit" className="primary" disabled={!name.trim() || busy}>Crear sala</button>
        </div>
        {failed && <p className="error" role="alert">No se pudo crear la sala. Probá de nuevo.</p>}
      </form>
      <p className="muted">Después sumás el agente desde la sala y le escribís.</p>
    </section>
  );
}
