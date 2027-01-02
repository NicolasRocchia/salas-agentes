import { useCallback, useEffect, useRef, useState } from 'react';
import { ADAPTER_IDS, ADAPTERS, type AdapterId, type AdapterInfo } from '../shared/adapters.ts';
import type { Texts } from '../shared/texts/index.ts';
import type { AdapterStatus } from '../shared/types.ts';
import { fetchAdapterStates } from './api.ts';
import { CopyButton } from './CopyButton.tsx';
import { describeProblem } from './problems.ts';
import { Rich } from './Rich.tsx';
import { useReturn } from './useReturn.ts';
import { useTexts } from './useTexts.ts';

export type AdapterStates = Record<AdapterId, AdapterStatus>;

export const allReady = (states: AdapterStates | null) =>
  states !== null && ADAPTER_IDS.every((id) => {
    const status = states[id];
    return status.ok && status.loggedIn === true;
  });

export function AgentSetup({ onStates }: { onStates?: (states: AdapterStates | null) => void }) {
  const t = useTexts().agentSetup;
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

  useReturn(() => {
    if (!allReady(states)) void check();
  });

  return (
    <div className="setup">
      <p className="muted">{t.intro}</p>
      {failed && <p className="error" role="alert">{t.checkFailed}</p>}
      <div role="status">
        {states && (
          <ul className="setup-list">
            {ADAPTER_IDS.map((id) => <AdapterCard key={id} id={id} status={states[id]} />)}
          </ul>
        )}
      </div>
      <div className="row">
        <button type="button" className="small" disabled={checking} onClick={check}>
          {checking ? t.checking : t.checkAgain}
        </button>
      </div>
    </div>
  );
}

function AdapterCard({ id, status }: { id: AdapterId; status: AdapterStatus }) {
  const { state } = useTexts().agentSetup;
  return (
    <li className="setup-card">
      <div className="setup-head">
        <strong>{ADAPTERS[id].label}</strong>
        <span className={stateClass(status)}>{stateOf(status, state)}</span>
      </div>
      <AdapterHelp id={id} status={status} />
    </li>
  );
}

function InstallCommand({ command }: { command: string }) {
  const t = useTexts().agentSetup;
  return (
    <div className="install-command">
      <code>{command}</code>
      <CopyButton small text={command} label={t.copyCommand} />
    </div>
  );
}

export function AdapterHelp({ id, status }: { id: AdapterId; status: AdapterStatus }) {
  const { agentSetup: t, errors } = useTexts();
  const { install, installMac, npmInstall, guide }: AdapterInfo = ADAPTERS[id];
  const { account, login } = t.programs[id];
  const isMac = /mac/i.test(navigator.platform);
  const missing = !status.ok && status.reason === 'missing';
  const loggedOut = status.ok && status.loggedIn === false;

  return (
    <>
      {status.ok && status.loggedIn === null && <p className="muted">{t.sessionUnknown({ version: status.version, login })}</p>}
      {loggedOut && <p>{t.logIn({ login })}</p>}
      {loggedOut && isMac && (
        <>
          <p>{t.installMacCommand}</p>
          <InstallCommand command={installMac} />
        </>
      )}
      {!status.ok && !missing && <p>{describeProblem(errors, status.problem)}</p>}
      {missing && (
        <>
          <p className="muted">{account}</p>
          <p>{isMac ? t.installMac : t.install}</p>
          <InstallCommand command={isMac ? installMac : install} />
          {npmInstall && <p className="muted">{t.withNode({ command: npmInstall })}</p>}
          <p>
            <Rich parts={t.afterInstall.parts({ login, guide: <a href={guide} target="_blank" rel="noreferrer">{t.guide}</a> })} />
          </p>
        </>
      )}
    </>
  );
}

export function stateClass(status: AdapterStatus): string {
  const tone = !status.ok || status.loggedIn === false ? 'problem' : status.loggedIn ? 'ready' : null;
  return ['setup-state', tone].filter(Boolean).join(' ');
}

function stateOf(status: AdapterStatus, t: Texts['agentSetup']['state']): string {
  if (!status.ok) return t[status.reason];
  if (status.loggedIn === false) return t.loggedOut;
  return status.loggedIn ? t.ready({ version: status.version }) : t.installed;
}
