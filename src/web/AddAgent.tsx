import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ADAPTER_IDS, ADAPTERS, MAX_MODEL_CHARS, modelsOf, type AdapterId } from '../shared/adapters.ts';
import type { AdapterStatus, Room } from '../shared/types.ts';
import { addAgent, fetchAdapters } from './api.ts';
import { ConnectChat } from './ConnectChat.tsx';
import { Dialog } from './Dialog.tsx';

const DEFAULT_MODEL = '';
const OTHER_MODEL = '*';
// El predeterminado de Claude Code puede ser el modelo que más uso gasta.
const INITIAL_MODEL: Record<AdapterId, string> = { 'claude-code': 'sonnet', codex: DEFAULT_MODEL };
const LOGIN: Record<AdapterId, string> = {
  'claude-code': 'abrí una terminal, corré "claude" y usá /login',
  codex: 'abrí una terminal y corré "codex login"',
};

function suggestName(room: Room, adapter: AdapterId): string {
  const { agentName } = ADAPTERS[adapter];
  return room.participants.some((participant) => participant.name === agentName) ? '' : agentName;
}

type Mode = 'menu' | 'managed' | 'new' | 'existing';

export function AddAgent({ room }: { room: Room }) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => setMode(null);

  return (
    <>
      <button className="secondary" onClick={() => setMode('menu')}>Sumar agente</button>
      {mode && (
        <Dialog titleId="add-agent-title" onClose={close}>
          <div className="dialog-form">
            <h2 id="add-agent-title">Sumar un agente</h2>
            {mode === 'menu' ? (
              <div className="entry-options">
                <button className="secondary" onClick={() => setMode('managed')}>
                  <strong>Que trabaje desde Salas</strong>
                  <span className="muted">La app lo despierta cuando le toca responder.</span>
                </button>
                <button className="secondary" onClick={() => setMode('new')}>
                  <strong>Abrir un chat conectado</strong>
                  <span className="muted">Un chat nuevo de Claude Code o Codex, que manejás vos.</span>
                </button>
                <button className="secondary" onClick={() => setMode('existing')}>
                  <strong>Traer un chat que ya uso</strong>
                  <span className="muted">Le pegás un texto y conserva lo que venían hablando.</span>
                </button>
              </div>
            ) : (
              <button className="small back" disabled={busy} onClick={() => setMode('menu')}>Volver</button>
            )}
            {mode === 'managed' && <AddAgentForm room={room} busy={busy} setBusy={setBusy} onDone={close} />}
            {(mode === 'new' || mode === 'existing') && <ConnectChat room={room} mode={mode} busy={busy} setBusy={setBusy} />}
          </div>
        </Dialog>
      )}
    </>
  );
}

interface AddAgentFormProps {
  room: Room;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onDone: () => void;
}

function AddAgentForm({ room, busy, setBusy, onDone }: AddAgentFormProps) {
  const [adapter, setAdapter] = useState<AdapterId>('claude-code');
  const [name, setName] = useState(() => suggestName(room, adapter));
  const [model, setModel] = useState(INITIAL_MODEL[adapter]);
  const [otherModel, setOtherModel] = useState('');
  const [adapters, setAdapters] = useState<Record<AdapterId, AdapterStatus> | null>(null);
  const [problem, setProblem] = useState('');
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Si la consulta falla, el alta vuelve a comprobarlo y muestra el problema.
  const check = () => fetchAdapters().then(setAdapters, () => {});
  useEffect(() => void check(), []);

  const status = adapters?.[adapter];
  const listed = (status?.ok && status.models) || modelsOf(adapter);
  const known = model === DEFAULT_MODEL || model === OTHER_MODEL || Object.hasOwn(listed, model);
  const selected = known ? model : DEFAULT_MODEL;
  const chosen = selected === OTHER_MODEL ? otherModel.trim() : selected;
  const ready = name.trim() !== '' && (selected !== OTHER_MODEL || chosen !== '') && status?.ok !== false;

  const changeAdapter = (next: AdapterId) => {
    if (name === suggestName(room, adapter)) setName(suggestName(room, next));
    setAdapter(next);
    setModel(INITIAL_MODEL[next]);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setProblem('');
    try {
      await addAgent(room.id, { name, adapter, model: chosen || null });
      if (mountedRef.current) onDone();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="dialog-form" onSubmit={submit}>
      <h3>Que trabaje desde Salas</h3>
      <p className="muted">
        La app lo despierta según las reglas de la sala. Si ya existe uno con ese nombre, se suma a esta sala con el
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
      {status && !status.ok && <p className="error" role="alert">{status.problem}</p>}
      {status?.ok && status.loggedIn === false && (
        <p className="error" role="alert">Falta iniciar sesión: {LOGIN[adapter]}.</p>
      )}
      {status && (!status.ok || status.loggedIn === false) && (
        <button type="button" className="small" onClick={check}>Volver a comprobar</button>
      )}
      {status?.ok && status.loggedIn !== false && <p className="muted">Versión {status.version}</p>}
      <label htmlFor="agent-name">Nombre, sin espacios</label>
      <input id="agent-name" maxLength={32} value={name} onChange={(event) => setName(event.target.value)} />
      <label htmlFor="agent-model">Modelo</label>
      <select id="agent-model" value={selected} onChange={(event) => setModel(event.target.value)}>
        <option value={DEFAULT_MODEL}>Predeterminado del programa</option>
        {Object.entries(listed).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        <option value={OTHER_MODEL}>Otro…</option>
      </select>
      {selected === DEFAULT_MODEL && (
        <p className="muted">El que el programa usa por defecto, sin tu configuración personal. Puede ser el que más uso gasta.</p>
      )}
      {selected === OTHER_MODEL && (
        <>
          <label htmlFor="agent-other-model">Nombre del modelo, como lo escribís en el programa</label>
          <input
            id="agent-other-model"
            maxLength={MAX_MODEL_CHARS}
            value={otherModel}
            onChange={(event) => setOtherModel(event.target.value)}
          />
        </>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="row">
        <button type="submit" className="primary" disabled={!ready || busy}>
          {busy ? 'Sumando…' : 'Sumar'}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={onDone}>Cancelar</button>
      </div>
    </form>
  );
}
