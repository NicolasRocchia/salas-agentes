import { useEffect, useRef, useState } from 'react';
import { ADAPTER_IDS, ADAPTERS, MAX_MODEL_CHARS, modelsOf, type AdapterId } from '../shared/adapters.ts';
import { nameKey } from '../shared/names.ts';
import type { AdapterStatus, Participant, Room } from '../shared/types.ts';
import { addAgent, fetchAdapters, fetchChatOptions, fetchRooms, Refusal, type ChatOptions } from './api.ts';
import { AdapterHelp, stateClass } from './AgentSetup.tsx';
import { ExistingChat, NewChat } from './ConnectChat.tsx';
import { Dialog } from './Dialog.tsx';

type Adapters = Record<AdapterId, AdapterStatus>;

interface NewAgent {
  name: string;
  adapter: AdapterId;
  model: string | null;
}

const DEFAULT_MODEL = '';
const OTHER_MODEL = '*';
const canAdd = (status: AdapterStatus | undefined) => status?.ok === true && status.loggedIn !== false;
const firstReady = (adapters: Adapters | null): AdapterId =>
  ADAPTER_IDS.find((id) => canAdd(adapters?.[id])) ?? 'claude-code';
const NAME_CONFLICT = 409;
const sameName = (one: string, other: string) => nameKey(one) === nameKey(other);

interface Names {
  room: Room;
  elsewhere: Participant[];
  rejected: string[];
}

const isTaken = ({ room, elsewhere, rejected }: Names, adapter: AdapterId, name: string) =>
  room.participants.some((participant) => sameName(participant.name, name)) ||
  elsewhere.some((participant) => sameName(participant.name, name) && participant.adapter !== adapter) ||
  rejected.some((refused) => sameName(refused, name));

function freeName(names: Names, adapter: AdapterId): string {
  const { agentName } = ADAPTERS[adapter];
  if (!isTaken(names, adapter, agentName)) return agentName;
  for (let number = 2; ; number++) {
    const candidate = `${agentName}-${number}`;
    if (!isTaken(names, adapter, candidate)) return candidate;
  }
}

function whyNotAdded(error: unknown, name: string): string {
  if (error instanceof Refusal && error.status === NAME_CONFLICT) {
    return `"${name}" ya lo usa otro participante de Salas. Sumalo con el nombre nuevo que te propongo, o elegí otro.`;
  }
  if (error instanceof Refusal) return `No se pudo sumar. ${error.message}`;
  if (error instanceof TypeError) return 'No se pudo sumar: no hay conexión con Salas. Probá de nuevo.';
  return `No se pudo sumar. ${(error as Error).message} Probá de nuevo.`;
}

export function AddAgent({ room, primary = false }: { room: Room; primary?: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button className={primary ? 'primary' : 'secondary'} onClick={() => setOpen(true)}>Sumar agente</button>
      {open && <AddAgentDialog room={room} onClose={() => setOpen(false)} />}
    </>
  );
}

export function AddAgentDialog({ room, onClose }: { room: Room; onClose: () => void }) {
  const [adapters, setAdapters] = useState<Adapters | null>(null);
  const [checking, setChecking] = useState(true);
  const [failed, setFailed] = useState(false);
  const [options, setOptions] = useState<ChatOptions | null>(null);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [elsewhere, setElsewhere] = useState<Participant[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const [adding, setAdding] = useState<AdapterId | null>(null);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState<{ adapter: AdapterId; text: string } | null>(null);
  const mountedRef = useRef(false);
  const busy = adding !== null || opening;

  const check = async () => {
    setChecking(true);
    setFailed(false);
    try {
      const found = await fetchAdapters();
      if (mountedRef.current) setAdapters(found);
    } catch {
      if (mountedRef.current) setFailed(true);
    } finally {
      if (mountedRef.current) setChecking(false);
    }
  };

  const loadOptions = () => {
    setOptionsFailed(false);
    fetchChatOptions().then(
      (found) => mountedRef.current && setOptions(found),
      () => mountedRef.current && setOptionsFailed(true),
    );
  };

  useEffect(() => {
    mountedRef.current = true;
    void check();
    loadOptions();
    fetchRooms().then(
      (rooms) => mountedRef.current && setElsewhere(rooms.filter(({ id }) => id !== room.id).flatMap(({ participants }) => participants)),
      () => {},
    );
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const add = async (agent: NewAgent) => {
    if (busy) return;
    setAdding(agent.adapter);
    setProblem(null);
    try {
      await addAgent(room.id, agent);
      if (mountedRef.current) onClose();
    } catch (error) {
      if (!mountedRef.current) return;
      if (error instanceof Refusal && error.status === NAME_CONFLICT) setRejected((before) => [...before, agent.name]);
      setProblem({ adapter: agent.adapter, text: whyNotAdded(error, agent.name) });
    } finally {
      if (mountedRef.current) setAdding(null);
    }
  };

  const names = { room, elsewhere, rejected };
  const waitingOptions = optionsFailed ? (
    <p className="error" role="alert">
      No pude consultar cómo conectar un chat.{' '}
      <button className="small" onClick={loadOptions}>Volver a intentar</button>
    </p>
  ) : (
    <p className="muted" role="status">Consultando…</p>
  );

  return (
    <Dialog titleId="add-agent-title" medium onClose={onClose}>
      <div className="dialog-form add-agent">
        <div className="add-head">
          <h2 id="add-agent-title">Sumar un agente</h2>
          <button className="small" disabled={busy} onClick={onClose}>Cerrar</button>
        </div>
        <p className="muted">Sumá una IA para conversar y trabajar en esta sala.</p>

        <section className="add-block" aria-labelledby="add-new-title">
          <h3 id="add-new-title">Agregar un agente nuevo</h3>
          <p className="muted">Responde desde Salas cuando le toca. No necesitás mantener otro chat abierto.</p>
          {failed && (
            <p className="error" role="alert">
              No pude revisar tus programas.{' '}
              <button className="small" onClick={() => void check()}>Volver a intentar</button>
            </p>
          )}
          <ul className="agent-cards">
            {ADAPTER_IDS.map((id) => (
              <ProgramCard
                key={id}
                id={id}
                names={names}
                status={adapters?.[id] ?? null}
                adding={adding === id}
                busy={busy}
                checking={checking}
                problem={problem?.adapter === id ? problem.text : ''}
                onAdd={add}
                onCheck={() => void check()}
              />
            ))}
          </ul>
          <details>
            <summary>Abrir en una ventana aparte</summary>
            {options ? (
              <NewChat room={room} options={options} adapters={adapters} initial={firstReady(adapters)} busy={busy} setBusy={setOpening} />
            ) : (
              waitingOptions
            )}
          </details>
        </section>

        <section className="add-block" aria-labelledby="add-existing-title">
          <h3 id="add-existing-title">¿Ya tenés un chat abierto que querés traer?</h3>
          {options ? <ExistingChat room={room} options={options} /> : waitingOptions}
        </section>
      </div>
    </Dialog>
  );
}

function cardState(status: AdapterStatus | null, checking: boolean): string {
  if (!status) return checking ? 'Comprobando…' : 'Sin comprobar';
  if (!status.ok) return status.reason === 'missing' ? 'Falta instalar' : 'No funciona';
  if (status.loggedIn === false) return 'Falta iniciar sesión';
  return status.loggedIn ? '✓ Listo' : 'Sesión sin confirmar';
}

interface ProgramCardProps {
  id: AdapterId;
  names: Names;
  status: AdapterStatus | null;
  adding: boolean;
  busy: boolean;
  checking: boolean;
  problem: string;
  onAdd: (agent: NewAgent) => Promise<void>;
  onCheck: () => void;
}

function ProgramCard({ id, names, status, adding, busy, checking, problem, onAdd, onCheck }: ProgramCardProps) {
  const { label, agentName } = ADAPTERS[id];
  const [typedName, setTypedName] = useState<string | null>(null);
  const [model, setModel] = useState(ADAPTERS[id].initialModel ?? DEFAULT_MODEL);
  const [otherModel, setOtherModel] = useState('');

  const ready = canAdd(status ?? undefined);
  const unsure = status?.ok === true && status.loggedIn === null;
  const missing = status?.ok === false && status.reason === 'missing';
  const noSession = status?.ok === true && status.loggedIn === false;
  const suggested = freeName(names, id);
  const name = typedName ?? suggested;
  const taken = name.trim() !== '' && isTaken(names, id, name);
  const reused = names.elsewhere.some((participant) => sameName(participant.name, name) && participant.adapter === id);
  const listed = (status?.ok && status.models) || modelsOf(id);
  const known = model === DEFAULT_MODEL || model === OTHER_MODEL || Object.hasOwn(listed, model);
  const selected = known ? model : DEFAULT_MODEL;
  const chosen = selected === OTHER_MODEL ? otherModel.trim() : selected;
  const complete = name.trim() !== '' && !taken && (selected !== OTHER_MODEL || chosen !== '');
  const modelText = chosen === '' ? `el modelo predeterminado de ${label}` : `${agentName} ${listed[chosen] ?? chosen}`;
  const action = unsure ? 'Sumar igual' : 'Sumar';

  return (
    <li className="setup-card">
      <div className="setup-head">
        <strong>{label}</strong>
        <span className={status ? stateClass(status) : 'setup-state'} role="status">{cardState(status, checking)}</span>
      </div>
      {(ready || !status) && (
        <>
          <p className="muted">Usará {modelText}. Se va a llamar {name.trim() || '…'}.</p>
          {reused && (
            <p className="muted">Ya usás a {name.trim()} en otra sala. Es el mismo agente: el modelo que elijas acá vale también ahí.</p>
          )}
          {unsure && (
            <p className="muted">
              No pude confirmar que tengas la sesión iniciada. Podés sumarlo igual; si falla, te aviso qué hacer.
            </p>
          )}
          <button
            className="primary"
            disabled={!ready || busy || !complete}
            aria-label={`${action} ${label}`}
            onClick={() => void onAdd({ name, adapter: id, model: chosen || null })}
          >
            {adding ? 'Sumando…' : action}
          </button>
          {problem && <p className="error" role="alert">{problem}</p>}
          <details>
            <summary>Cambiar nombre o modelo</summary>
            <div className="dialog-form">
              <label htmlFor={`agent-name-${id}`}>Nombre</label>
              <input
                id={`agent-name-${id}`}
                maxLength={32}
                value={name}
                onChange={(event) => setTypedName(event.target.value)}
              />
              {taken && (
                <p className="error" role="alert">
                  Ese nombre ya está usado. Te propongo{' '}
                  <button className="small" onClick={() => setTypedName(null)}>{suggested}</button>
                </p>
              )}
              <label htmlFor={`agent-model-${id}`}>Modelo</label>
              <select id={`agent-model-${id}`} value={selected} onChange={(event) => setModel(event.target.value)}>
                <option value={DEFAULT_MODEL}>Predeterminado de {label}</option>
                {Object.entries(listed).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                <option value={OTHER_MODEL}>Otro…</option>
              </select>
              {selected === DEFAULT_MODEL && (
                <p className="muted">El que {label} elige solo, sin tu configuración personal. Puede ser el que más uso gasta.</p>
              )}
              {selected === OTHER_MODEL && (
                <>
                  <label htmlFor={`agent-other-model-${id}`}>Nombre del modelo, como lo escribís en {label}</label>
                  <input
                    id={`agent-other-model-${id}`}
                    maxLength={MAX_MODEL_CHARS}
                    value={otherModel}
                    onChange={(event) => setOtherModel(event.target.value)}
                  />
                </>
              )}
            </div>
          </details>
        </>
      )}
      {status && !ready && (
        <>
          <p>
            {missing && `Falta instalar ${label} en esta PC.`}
            {noSession && `Falta iniciar sesión en ${label}.`}
            {!status.ok && !missing && status.problem}
          </p>
          {(missing || noSession) && (
            <details>
              <summary>{missing ? 'Ver cómo instalarlo' : 'Ver cómo hacerlo'}</summary>
              <AdapterHelp id={id} status={status} />
            </details>
          )}
          <button className="small" disabled={checking} onClick={onCheck}>
            {checking ? 'Comprobando…' : 'Ya lo hice, comprobar'}
          </button>
        </>
      )}
    </li>
  );
}
