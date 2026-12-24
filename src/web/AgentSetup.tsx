import { useCallback, useEffect, useRef, useState } from 'react';
import { ADAPTER_IDS, ADAPTERS, type AdapterId, type AdapterInfo } from '../shared/adapters.ts';
import type { AdapterStatus } from '../shared/types.ts';
import { fetchAdapterStates } from './api.ts';
import { CopyButton } from './CopyButton.tsx';

export type AdapterStates = Record<AdapterId, AdapterStatus>;

export function AgentSetup({ onStates }: { onStates?: (states: AdapterStates | null) => void }) {
  const [states, setStates] = useState<AdapterStates | null>(null);
  const report = (found: AdapterStates | null) => {
    setStates(found);
    onStates?.(found);
  };
  const [checking, setChecking] = useState(true);
  const [failed, setFailed] = useState(false);
  const mountedRef = useRef(false);
  const checkingRef = useRef(false);

  const check = useCallback(async () => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    setFailed(false);
    try {
      const found = await fetchAdapterStates();
      if (mountedRef.current) report(found);
    } catch {
      if (mountedRef.current) {
        report(null);
        setFailed(true);
      }
    } finally {
      checkingRef.current = false;
      if (mountedRef.current) setChecking(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void check();
    return () => {
      mountedRef.current = false;
    };
  }, [check]);

  return (
    <div className="setup">
      <p className="muted">
        Los agentes son programas que instalás aparte y usan tu propia cuenta. Con uno alcanza.
      </p>
      {failed && <p className="error" role="alert">No pude comprobar qué tenés instalado. Probá de nuevo.</p>}
      <div role="status">
        {states && (
          <ul className="setup-list">
            {ADAPTER_IDS.map((id) => <AdapterCard key={id} id={id} status={states[id]} />)}
          </ul>
        )}
      </div>
      <div className="row">
        <button type="button" className="small" disabled={checking} onClick={check}>
          {checking ? 'Comprobando…' : 'Volver a comprobar'}
        </button>
      </div>
    </div>
  );
}

function AdapterCard({ id, status }: { id: AdapterId; status: AdapterStatus }) {
  return (
    <li className="setup-card">
      <div className="setup-head">
        <strong>{ADAPTERS[id].label}</strong>
        <span className={stateClass(status)}>
          {stateOf(status)}
        </span>
      </div>
      <AdapterHelp id={id} status={status} />
    </li>
  );
}

export function AdapterHelp({ id, status }: { id: AdapterId; status: AdapterStatus }) {
  const { account, install, installMac, otherInstall, guide, login }: AdapterInfo = ADAPTERS[id];
  const isMac = /mac/i.test(navigator.platform);
  const command = isMac ? installMac : install;
  const missing = !status.ok && status.reason === 'missing';

  return (
    <>
      {status.ok && status.loggedIn === null && (
        <p className="muted">
          Versión {status.version}. No pude confirmar si tiene la sesión iniciada. Si al responder falla, {login}.
        </p>
      )}
      {status.ok && status.loggedIn === false && <p>Para iniciar sesión, {login}. Después volvé a comprobar.</p>}
      {!status.ok && !missing && <p>{status.problem}</p>}
      {missing && (
        <>
          <p className="muted">{account}</p>
          <p>Para instalarlo, abrí {isMac ? 'la app Terminal' : 'PowerShell desde el menú Inicio'}, pegá esto y apretá Enter:</p>
          <div className="install-command">
            <code>{command}</code>
            <CopyButton small text={command} label="Copiar comando" />
          </div>
          {otherInstall && <p className="muted">{otherInstall}</p>}
          <p>
            Cuando termine, {login}. Después volvé a comprobar.{' '}
            <a href={guide} target="_blank" rel="noreferrer">Guía oficial de instalación</a>
          </p>
        </>
      )}
    </>
  );
}

export function stateClass(status: AdapterStatus): string {
  if (!status.ok || status.loggedIn === false) return 'setup-state problem';
  return status.loggedIn ? 'setup-state ready' : 'setup-state';
}

function stateOf(status: AdapterStatus): string {
  if (!status.ok) {
    return { missing: 'No lo encontré', outdated: 'Versión vieja', broken: 'No responde' }[status.reason];
  }
  if (status.loggedIn === false) return 'Falta iniciar sesión';
  return status.loggedIn ? `Listo · versión ${status.version}` : 'Instalado';
}
