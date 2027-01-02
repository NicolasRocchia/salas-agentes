import { useCallback, useEffect, useRef, useState } from 'react';
import { ADAPTER_IDS, ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import type { Connection, ProgramConnection } from '../shared/connections.ts';
import { changeConnection, fetchConnection, tell } from './api.ts';
import { Command } from './Command.tsx';
import { commandFor, describeConnection, describeDifference, type Target } from './connectionText.ts';
import { CopyButton } from './CopyButton.tsx';
import { Dialog } from './Dialog.tsx';
import { Rich } from './Rich.tsx';
import { useReturn } from './useReturn.ts';
import { useTexts } from './useTexts.ts';

type Conflict = Extract<Connection, { state: 'different' }>;
type Action = 'connect' | 'update' | 'remove';

const SLOW_MS = 30_000;

interface ProgramConnectionsProps {
  target: Target;
  canConnect: boolean;
  onState: (adapter: AdapterId, state: ProgramConnection | null) => void;
}

export function ProgramConnections({ target, canConnect, onState }: ProgramConnectionsProps) {
  const t = useTexts().programConnections;
  if (canConnect) return ADAPTER_IDS.map((adapter) => <ProgramRow key={adapter} adapter={adapter} target={target} onState={onState} />);
  return (
    <>
      <p className="muted">{t.commandsOnly}</p>
      {ADAPTER_IDS.map((adapter) => (
        <div key={adapter}>
          {adapter === 'codex' && <p className="muted">{t.codexReplaces({ name: target.name })}</p>}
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
  const texts = useTexts();
  const { programConnections: t, actions } = texts;
  const { state, failed, checking, refresh } = useConnection(adapter, onState);
  const [working, setWorking] = useState<Action | null>(null);
  const [slow, setSlow] = useState(false);
  const [failure, setFailure] = useState<{ action: Action; error: unknown } | null>(null);
  const told = failure && tell(texts, failure.error);
  const problem = told !== null && failure?.action === 'connect' ? t.connectFailed({ reason: told }) : told;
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
    ? t.working[working]
    : checking ? t.checking
    : failed ? t.queryFailed({ program: label }) : describeConnection(texts, adapter, state, target, justDone);
  const shown = working || failed ? null : state;
  const connected = shown?.state === 'same' || shown?.state === 'outdated';
  useReturn(() => {
    if (!pending && !connected && !removing && !conflict) void refresh();
  });

  return (
    <section ref={row} tabIndex={-1} className="program-connection" aria-label={t.card({ program: label })}>
      <p role="status" className={connected && !checking ? 'invitation-state joined' : 'invitation-state'}>{status}</p>
      {pending && slow && <p role="status" className="muted">{t.slow({ program: label })}</p>}
      {problem && !working && <p className="error" role="alert">{problem}</p>}
      {failed && !working && <RefreshButton label={t.retry} onClick={refresh} />}
      {shown?.state === 'missing-program' && <RefreshButton label={t.recheck} onClick={refresh} />}
      {shown?.state === 'absent' && (
        <>
          <div className="row">
            <button type="button" className="secondary" onClick={() => void change('connect')}>{t.connect({ program: label })}</button>
          </div>
          <p className="muted">{t.connectHelp({ program: label })}</p>
          <details>
            <summary>{t.details}</summary>
            <p className="muted"><Rich parts={t.address.parts({ address: <span className="mono">{target.url}</span> })} /></p>
            <CommandRow label={adapter === 'claude-code' ? t.commands.manual : t.commands.same} command={commandFor(adapter, 'add', target)} />
            <CommandRow label={t.commands.undo} command={commandFor(adapter, 'remove', target)} />
            {adapter === 'claude-code' && <p className="muted">{t.claudeBackup}</p>}
          </details>
        </>
      )}
      {connected && (
        <details>
          <summary>{t.details}</summary>
          <p className="muted">{t.otherConfig}</p>
          {shown?.state === 'outdated' && (
            <>
              <p className="muted">{t.updateHelp}</p>
              <div className="row">
                <button type="button" className="small" onClick={() => void change('update')}>{t.update}</button>
              </div>
            </>
          )}
          <div className="row">
            <button type="button" className="small" onClick={() => setRemoving(true)}>{t.remove}</button>
          </div>
        </details>
      )}
      {shown?.state === 'different' && (
        <div className="row">
          <button type="button" className="small" onClick={() => setConflict(shown)}>{t.seeDifference}</button>
        </div>
      )}
      {shown?.state === 'unreadable' && (
        <>
          <RefreshButton label={t.retry} onClick={refresh} />
          <details>
            <summary>{t.byHand}</summary>
            <p className="muted">{t.byHandFirst}</p>
            <CommandRow label={t.commands.get} command={commandFor(adapter, 'get', target)} />
            <p className="muted">{adapter === 'codex' ? t.addOrReplace : t.addIfMissing}</p>
            <CommandRow label={t.commands.add} command={commandFor(adapter, 'add', target)} />
          </details>
        </>
      )}
      {removing && (
        <Dialog titleId="connection-remove-title" describedBy="connection-remove-text" onClose={() => setRemoving(false)}>
          <div className="dialog-form">
            <h2 id="connection-remove-title">{t.removeDialog.title({ program: label })}</h2>
            <p id="connection-remove-text">{t.removeDialog.text({ program: label })}</p>
            <div className="row">
              <button type="button" className="primary" onClick={() => void change('remove')}>{t.remove}</button>
              <button type="button" className="secondary" data-initial-focus onClick={() => setRemoving(false)}>{actions.cancel}</button>
            </div>
          </div>
        </Dialog>
      )}
      {conflict && (
        <Dialog titleId="connection-conflict-title" describedBy="connection-conflict-text" onClose={() => setConflict(null)}>
          <div className="dialog-form">
            <h2 id="connection-conflict-title">{t.conflict.title({ name: target.name })}</h2>
            <div id="connection-conflict-text">
              <h3>{t.conflict.yours}</h3>
              {describeDifference(t.difference, conflict).map((line) => <p key={line}>{line}</p>)}
              <h3>{t.conflict.ours}</h3>
              <p className="mono">{target.url}</p>
              <p className="muted">{adapter === 'codex' ? t.conflict.lostIfReplaced : t.conflict.lostIfRemoved}</p>
            </div>
            {adapter === 'codex' ? (
              <div className="row">
                <button type="button" className="primary" onClick={() => void change('connect', conflict.seen)}>{t.conflict.replace}</button>
                <button type="button" className="secondary" data-initial-focus onClick={() => setConflict(null)}>{t.conflict.keep}</button>
              </div>
            ) : (
              <>
                <p>{t.conflict.byHand}</p>
                <CommandRow label={t.commands.removePrevious} command={commandFor(adapter, 'remove', target)} />
                <CommandRow label={t.commands.addOurs} command={commandFor(adapter, 'add', target)} />
                <div className="row">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setConflict(null);
                      void refresh();
                    }}
                  >
                    {t.recheck}
                  </button>
                  <button type="button" className="secondary" data-initial-focus onClick={() => setConflict(null)}>{t.conflict.keep}</button>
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
  const t = useTexts().programConnections.commands;
  return (
    <div className="setup-command">
      <span>{label}</span>
      <Command text={command} />
      <CopyButton text={command} label={t.copy} title={t.copyTitle({ label })} small />
    </div>
  );
}
