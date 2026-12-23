import { useCallback, useEffect, useRef, useState } from 'react';
import { ADAPTER_IDS, ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import type { Connection, ProgramConnection } from '../shared/connections.ts';
import { changeConnection, fetchConnection, tell } from './api.ts';
import { Command } from './Command.tsx';
import { commandFor, describeConnection, describeDifference, type Target } from './connectionText.ts';
import { CopyButton } from './CopyButton.tsx';
import { Dialog } from './Dialog.tsx';
import { useTexts } from './useTexts.ts';

type Conflict = Extract<Connection, { state: 'different' }>;
type Action = 'connect' | 'update' | 'remove';

const WORKING: Record<Action, string> = {
  connect: 'Conectando…',
  update: 'Actualizando la conexión…',
  remove: 'Quitando la conexión…',
};

const SLOW_MS = 30_000;

interface ProgramConnectionsProps {
  target: Target;
  canConnect: boolean;
  onState: (adapter: AdapterId, state: ProgramConnection | null) => void;
}

export function ProgramConnections({ target, canConnect, onState }: ProgramConnectionsProps) {
  if (canConnect) return ADAPTER_IDS.map((adapter) => <ProgramRow key={adapter} adapter={adapter} target={target} onState={onState} />);
  return (
    <>
      <p className="muted">Para conectar con un botón, usá la app de Salas. Desde acá podés copiar el comando.</p>
      {ADAPTER_IDS.map((adapter) => (
        <div key={adapter}>
          {adapter === 'codex' && (
            <p className="muted">Si Codex ya tiene una conexión llamada "{target.name}", este comando la reemplaza sin avisar.</p>
          )}
          <CommandRow label={ADAPTERS[adapter].label} command={commandFor(adapter, 'add', target)} />
        </div>
      ))}
    </>
  );
}

function useConnection(adapter: AdapterId, onState: ProgramConnectionsProps['onState']) {
  const [state, setState] = useState<ProgramConnection | null>(null);
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const turn = ++latest.current;
    setChecking(true);
    const loaded = await fetchConnection(adapter).catch(() => null);
    if (turn !== latest.current) return;
    setChecking(false);
    setFailed(loaded === null);
    setState(loaded);
    onState(adapter, loaded);
  }, [adapter, onState]);

  useEffect(() => {
    void refresh();
    return () => {
      latest.current++;
    };
  }, [refresh]);

  return { state, failed, checking, refresh };
}

interface ProgramRowProps {
  adapter: AdapterId;
  target: Target;
  onState: ProgramConnectionsProps['onState'];
}

function ProgramRow({ adapter, target, onState }: ProgramRowProps) {
  const t = useTexts();
  const { state, failed, checking, refresh } = useConnection(adapter, onState);
  const [working, setWorking] = useState<Action | null>(null);
  const [slow, setSlow] = useState(false);
  const [failure, setFailure] = useState<{ action: Action; error: unknown } | null>(null);
  const told = failure && tell(t, failure.error);
  const problem = failure?.action === 'connect' ? `No se pudo conectar: ${told}` : told;
  const [justDone, setJustDone] = useState<'connect' | 'update'>();
  const [removing, setRemoving] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const row = useRef<HTMLElement>(null);
  const changed = useRef(false);
  const running = useRef(false);
  const { label } = ADAPTERS[adapter];

  // La consulta espera al cambio en curso: al reabrir la pantalla, la demora se ve como una consulta que no termina.
  const pending = working !== null || checking;
  useEffect(() => {
    setSlow(false);
    if (!pending) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  // Después de un cambio desaparece el botón que tenía el foco: pasa a la fila, salvo que la persona ya esté en otra cosa.
  useEffect(() => {
    if (working) changed.current = true;
    else if (changed.current) {
      changed.current = false;
      if (document.activeElement === document.body) row.current?.focus();
    }
  }, [working]);

  const change = async (action: Action, seen?: string) => {
    if (running.current) return;
    running.current = true;
    setRemoving(false);
    setConflict(null);
    setFailure(null);
    setJustDone(undefined);
    setWorking(action);
    onState(adapter, null);
    try {
      const after = await changeConnection(adapter, action, seen);
      if (action !== 'remove' && after.state === 'same') setJustDone(action);
    } catch (error) {
      setFailure({ action, error });
    } finally {
      await refresh();
      running.current = false;
      setWorking(null);
    }
  };

  const status = working
    ? WORKING[working]
    : checking ? 'Comprobando…'
    : failed ? `No pude consultar la conexión de ${label}.` : describeConnection(adapter, state, target, justDone);
  const shown = working || failed ? null : state;
  const connected = shown?.state === 'same' || shown?.state === 'outdated';

  return (
    <section ref={row} tabIndex={-1} className="program-connection" aria-label={`Conexión de ${label}`}>
      <p role="status" className={connected && !checking ? 'invitation-state joined' : 'invitation-state'}>{status}</p>
      {pending && slow && (
        <p role="status" className="muted">
          Está tardando más de lo normal. Puede que {label} no responda. Podés seguir usando Salas; si no termina en unos
          minutos, cerrala y volvé a abrirla.
        </p>
      )}
      {problem && !working && <p className="error" role="alert">{problem}</p>}
      {failed && !working && <RefreshButton label="Volver a intentar" onClick={refresh} />}
      {shown?.state === 'missing-program' && <RefreshButton label="Ya lo hice, comprobar" onClick={refresh} />}
      {shown?.state === 'absent' && (
        <>
          <div className="row">
            <button type="button" className="secondary" onClick={() => void change('connect')}>Conectar {label}</button>
          </div>
          <p className="muted">Agrega a Salas en la configuración de {label} de tu usuario. Vale para todos tus proyectos.</p>
          <details>
            <summary>Ver detalles</summary>
            <p className="muted">Dirección: <span className="mono">{target.url}</span></p>
            <CommandRow
              label={adapter === 'claude-code' ? 'Para conectarlo a mano, con la espera corta' : 'Hace lo mismo que este comando'}
              command={commandFor(adapter, 'add', target)}
            />
            <CommandRow label="Para deshacerlo" command={commandFor(adapter, 'remove', target)} />
            {adapter === 'claude-code' && <p className="muted">Claude Code guarda una copia de su configuración cada vez que se cambia.</p>}
          </details>
        </>
      )}
      {connected && (
        <details>
          <summary>Ver detalles</summary>
          <p className="muted">Si tu chat no ve a Salas, puede que ese proyecto use otra configuración.</p>
          {shown?.state === 'outdated' && (
            <>
              <p className="muted">
                Si tu chat gasta uso mientras escucha, como en las versiones viejas de Claude Code, actualizá la conexión: va a
                esperar de a 4 minutos, en lugar de 50 segundos. Vale para los chats que abras después.
              </p>
              <div className="row">
                <button type="button" className="small" onClick={() => void change('update')}>Actualizar conexión</button>
              </div>
            </>
          )}
          <div className="row">
            <button type="button" className="small" onClick={() => setRemoving(true)}>Quitar la conexión</button>
          </div>
        </details>
      )}
      {shown?.state === 'different' && (
        <div className="row">
          <button type="button" className="small" onClick={() => setConflict(shown)}>Ver diferencia</button>
        </div>
      )}
      {shown?.state === 'unreadable' && (
        <>
          <RefreshButton label="Volver a intentar" onClick={refresh} />
          <details>
            <summary>Cómo revisarla a mano</summary>
            <p className="muted">Abrí PowerShell y mirá primero si ya hay una conexión con ese nombre:</p>
            <CommandRow label="Ver la conexión" command={commandFor(adapter, 'get', target)} />
            <p className="muted">
              Si no existe, este comando la agrega.
              {adapter === 'codex' && ' Si existe, la reemplaza sin avisar y la anterior se pierde.'}
            </p>
            <CommandRow label="Agregar la conexión" command={commandFor(adapter, 'add', target)} />
          </details>
        </>
      )}
      {removing && (
        <Dialog titleId="connection-remove-title" describedBy="connection-remove-text" onClose={() => setRemoving(false)}>
          <div className="dialog-form">
            <h2 id="connection-remove-title">¿Quitar la conexión de {label}?</h2>
            <p id="connection-remove-text">
              Los chats nuevos de {label} no van a ver a Salas. Los que ya entraron a una sala no salen de ella. Los agentes que
              maneja Salas siguen funcionando.
            </p>
            <div className="row">
              <button type="button" className="primary" onClick={() => void change('remove')}>Quitar la conexión</button>
              <button type="button" className="secondary" data-initial-focus onClick={() => setRemoving(false)}>Cancelar</button>
            </div>
          </div>
        </Dialog>
      )}
      {conflict && (
        <Dialog titleId="connection-conflict-title" describedBy="connection-conflict-text" onClose={() => setConflict(null)}>
          <div className="dialog-form">
            <h2 id="connection-conflict-title">Ya hay otra conexión llamada "{target.name}"</h2>
            <div id="connection-conflict-text">
              <h3>La que tenés</h3>
              {describeDifference(conflict).map((line) => <p key={line}>{line}</p>)}
              <h3>La de Salas</h3>
              <p className="mono">{target.url}</p>
              <p className="muted">
                {adapter === 'codex' ? 'Si la reemplazás, la' : 'Si la quitás, la'} conexión anterior se borra y Salas no guarda una copia.
              </p>
            </div>
            {adapter === 'codex' ? (
              <div className="row">
                <button type="button" className="primary" onClick={() => void change('connect', conflict.seen)}>Reemplazar</button>
                <button type="button" className="secondary" data-initial-focus onClick={() => setConflict(null)}>Dejar como está</button>
              </div>
            ) : (
              <>
                <p>Salas no la reemplaza. Para hacerlo a mano, corré estos dos comandos en PowerShell, en este orden:</p>
                <CommandRow label="1. Quitar la anterior" command={commandFor(adapter, 'remove', target)} />
                <CommandRow label="2. Agregar la de Salas" command={commandFor(adapter, 'add', target)} />
                <div className="row">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setConflict(null);
                      void refresh();
                    }}
                  >
                    Ya lo hice, comprobar
                  </button>
                  <button type="button" className="secondary" data-initial-focus onClick={() => setConflict(null)}>Dejar como está</button>
                </div>
              </>
            )}
          </div>
        </Dialog>
      )}
    </section>
  );
}

function RefreshButton({ label, onClick }: { label: string; onClick: () => Promise<void> }) {
  return (
    <div className="row">
      <button type="button" className="small" onClick={() => void onClick()}>{label}</button>
    </div>
  );
}

function CommandRow({ label, command }: { label: string; command: string }) {
  return (
    <div className="setup-command">
      <span>{label}</span>
      <Command text={command} />
      <CopyButton text={command} label="Copiar" title={`Copiar: ${label}`} small />
    </div>
  );
}
