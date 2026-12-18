import { useState, type FormEvent } from 'react';
import { ADAPTER_IDS, ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import type { Room } from '../shared/types.ts';
import { AgentSetup, type AdapterStates } from './AgentSetup.tsx';
import { createRoom } from './api.ts';

export interface Trial {
  clientId: string;
  name: string;
  adapter: AdapterId;
  working: boolean;
}

interface WelcomeProps {
  trial: Trial | null;
  problem: string;
  onTry: (name: string, adapter: AdapterId) => void;
  onCreated: (room: Room) => void;
}

function readyAdapter(states: AdapterStates | null): AdapterId | null {
  if (!states) return null;
  const withSession = (wanted: boolean | null) =>
    ADAPTER_IDS.find((id) => {
      const status = states[id];
      return status.ok && status.loggedIn === wanted;
    });
  return withSession(true) ?? withSession(null) ?? null;
}

export function Welcome({ trial, problem, onTry, onCreated }: WelcomeProps) {
  const [name, setName] = useState('Primera sala');
  const [states, setStates] = useState<AdapterStates | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const adapter = trial?.adapter ?? readyAdapter(states);
  const locked = trial !== null || busy;

  const createEmpty = async () => {
    if (!name.trim() || locked) return;
    setBusy(true);
    setFailed(false);
    try {
      onCreated(await createRoom(name));
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!adapter) void createEmpty();
    else if (name.trim() && !busy && !trial?.working) {
      setFailed(false);
      onTry(name, adapter);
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
      <AgentSetup onStates={setStates} />
      <h2>2. Creá tu primera sala</h2>
      <form className="welcome-form" onSubmit={submit}>
        <label htmlFor="first-room-name">Nombre de la sala</label>
        <input
          id="first-room-name"
          maxLength={80}
          disabled={locked}
          value={trial?.name ?? name}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="row">
          <button type={adapter ? 'submit' : 'button'} className="primary" disabled={!adapter || !name.trim() || busy || trial?.working}>
            {trial?.working
              ? 'Creando la sala…'
              : trial
                ? 'Reintentar'
                : adapter ? `Probar ahora con ${ADAPTERS[adapter].agentName}` : 'Probar ahora'}
          </button>
          <button
            type={adapter ? 'button' : 'submit'}
            className="secondary"
            disabled={!name.trim() || locked}
            onClick={adapter ? createEmpty : undefined}
          >
            Crear sala vacía
          </button>
        </div>
        {(failed || problem) && (
          <p className="error" role="alert">{failed ? 'No se pudo crear la sala. Probá de nuevo.' : problem}</p>
        )}
      </form>
      <p className="muted">
        {adapter
          ? `«Probar ahora» crea la sala con ${ADAPTERS[adapter].agentName} adentro y te deja escrito el primer mensaje, sin enviarlo. Cada respuesta gasta uso de tu cuenta.`
          : 'Cuando haya un agente listo vas a poder probar con un clic. Mientras tanto podés crear una sala vacía y sumar el agente después.'}
      </p>
    </section>
  );
}
