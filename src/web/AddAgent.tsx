import { useEffect, useRef, useState } from 'react';
import { ADAPTER_IDS, ADAPTERS, MAX_MODEL_CHARS, modelNotesOf, modelsOf, type AdapterId } from '../shared/adapters.ts';
import type { errors as refusals } from '../shared/texts/errors/es.ts';
import type { Texts } from '../shared/texts/index.ts';
import type { AdapterStatus, Participant, Room } from '../shared/types.ts';
import { freeName, isTaken, sameName, type Names } from './agentNames.ts';
import { addAgent, fetchAdapters, fetchChatOptions, fetchRooms, Refusal, tell, type ChatOptions } from './api.ts';
import { AdapterHelp, allReady, stateClass } from './AgentSetup.tsx';
import { ExistingChat, NewChat } from './ConnectChat.tsx';
import { Dialog } from './Dialog.tsx';
import { describeProblem } from './problems.ts';
import { Rich } from './Rich.tsx';
import { useReturn } from './useReturn.ts';
import { useTexts } from './useTexts.ts';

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
const NAME_IN_USE = 'agent_name_other_kind' satisfies keyof typeof refusals;
const nameInUse = (error: unknown) => error instanceof Refusal && error.problem?.code === NAME_IN_USE;

function whyNotAdded(texts: Texts, error: unknown, name: string): string {
  const t = texts.addAgent;
  if (nameInUse(error)) return t.nameInUse({ name });
  if (error instanceof Refusal) return t.refused({ reason: tell(texts, error) });
  if (error instanceof TypeError) return t.offline;
  return t.failed({ reason: tell(texts, error) });
}

function fixedModels(id: AdapterId, t: Texts['addAgent']): Record<string, string> {
  const notes = modelNotesOf(id);
  return Object.fromEntries(
    Object.entries(modelsOf(id)).map(([value, model]) => {
      const note = notes[value];
      return [value, note ? t.notedModel({ model, note: t.modelNote[note] }) : model];
    }),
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
  const texts = useTexts();
  const { addAgent: t, actions } = texts;
  const [problem, setProblem] = useState<{ adapter: AdapterId; error: unknown; name: string } | null>(null);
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

  useReturn(() => {
    if (!checking && !busy && !allReady(adapters)) void check();
  });

  const add = async (agent: NewAgent) => {
    if (busy) return;
    setAdding(agent.adapter);
    setProblem(null);
    try {
      await addAgent(room.id, agent);
      if (mountedRef.current) onClose();
    } catch (error) {
      if (!mountedRef.current) return;
      if (nameInUse(error)) setRejected((before) => [...before, agent.name]);
      setProblem({ adapter: agent.adapter, error, name: agent.name });
    } finally {
      if (mountedRef.current) setAdding(null);
    }
  };

  const names = { room, elsewhere, rejected };
  const waitingOptions = optionsFailed ? (
    <p className="error" role="alert">
      {t.optionsUnchecked}{' '}
      <button className="small" onClick={loadOptions}>{t.retry}</button>
    </p>
  ) : (
    <p className="muted" role="status">{t.asking}</p>
  );

  return (
    <Dialog titleId="add-agent-title" medium onClose={onClose}>
      <div className="dialog-form add-agent">
        <div className="dialog-head">
          <h2 id="add-agent-title">{t.title}</h2>
          <button className="small" disabled={busy} onClick={onClose}>{actions.close}</button>
        </div>
        <p className="muted">{t.intro}</p>

        <section className="dialog-block" aria-labelledby="add-new-title">
          <h3 id="add-new-title">{t.newTitle}</h3>
          <p className="muted">{t.newHelp}</p>
          {failed && (
            <p className="error" role="alert">
              {t.programsUnchecked}{' '}
              <button className="small" onClick={() => void check()}>{t.retry}</button>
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
                problem={problem?.adapter === id ? whyNotAdded(texts, problem.error, problem.name) : ''}
                onAdd={add}
                onCheck={() => void check()}
              />
            ))}
          </ul>
          <details>
            <summary>{t.ownWindow}</summary>
            {options ? (
              <NewChat room={room} options={options} adapters={adapters} initial={firstReady(adapters)} busy={busy} setBusy={setOpening} />
            ) : (
              waitingOptions
            )}
          </details>
        </section>

        <section className="dialog-block" aria-labelledby="add-existing-title">
          <h3 id="add-existing-title">{t.existingTitle}</h3>
          {options ? <ExistingChat room={room} options={options} /> : waitingOptions}
        </section>
      </div>
    </Dialog>
  );
}

function cardState(t: Texts['addAgent']['state'], status: AdapterStatus | null, checking: boolean): string {
  if (!status) return checking ? t.checking : t.unchecked;
  if (!status.ok) return status.reason === 'missing' ? t.missing : t.broken;
  if (status.loggedIn === false) return t.loggedOut;
  return status.loggedIn ? t.ready : t.unsure;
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
  const { addAgent: t, agentSetup, errors } = useTexts();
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
  const listed = (status?.ok && status.models) || fixedModels(id, t);
  const known = model === DEFAULT_MODEL || model === OTHER_MODEL || Object.hasOwn(listed, model);
  const selected = known ? model : DEFAULT_MODEL;
  const chosen = selected === OTHER_MODEL ? otherModel.trim() : selected;
  const complete = name.trim() !== '' && !taken && (selected !== OTHER_MODEL || chosen !== '');
  const shownName = name.trim() || '…';

  return (
    <li className="setup-card">
      <div className="setup-head">
        <strong>{label}</strong>
        <span className={status ? stateClass(status) : 'setup-state'} role="status">{cardState(t.state, status, checking)}</span>
      </div>
      {(ready || !status) && (
        <>
          <p className="muted">
            {chosen === ''
              ? t.willUseDefault({ program: label, name: shownName })
              : t.willUse({ agent: agentName, model: listed[chosen] ?? chosen, name: shownName })}
          </p>
          {reused && <p className="muted">{t.reused({ name: name.trim() })}</p>}
          {unsure && <p className="muted">{t.unsure}</p>}
          <button
            className="primary"
            disabled={!ready || busy || !complete}
            aria-label={(unsure ? t.addProgramAnyway : t.addProgram)({ program: label })}
            onClick={() => void onAdd({ name, adapter: id, model: chosen || null })}
          >
            {adding ? t.adding : unsure ? t.addAnyway : t.add}
          </button>
          {problem && <p className="error" role="alert">{problem}</p>}
          <details>
            <summary>{t.change}</summary>
            <div className="dialog-form">
              <label htmlFor={`agent-name-${id}`}>{t.name}</label>
              <input
                id={`agent-name-${id}`}
                maxLength={32}
                value={name}
                onChange={(event) => setTypedName(event.target.value)}
              />
              {taken && (
                <p className="error" role="alert">
                  <Rich parts={t.nameTaken.parts({ name: <button className="small" onClick={() => setTypedName(null)}>{suggested}</button> })} />
                </p>
              )}
              <label htmlFor={`agent-model-${id}`}>{t.model}</label>
              <select id={`agent-model-${id}`} value={selected} onChange={(event) => setModel(event.target.value)}>
                <option value={DEFAULT_MODEL}>{t.defaultModel({ program: label })}</option>
                {Object.entries(listed).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                <option value={OTHER_MODEL}>{t.otherModel}</option>
              </select>
              {selected === DEFAULT_MODEL && <p className="muted">{t.defaultHelp({ program: label })}</p>}
              {selected === OTHER_MODEL && (
                <>
                  <label htmlFor={`agent-other-model-${id}`}>{t.otherLabel({ program: label })}</label>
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
            {missing && t.missing({ program: label })}
            {noSession && t.loggedOut({ program: label })}
            {!status.ok && !missing && describeProblem(errors, status.problem)}
          </p>
          {(missing || noSession) && (
            <details>
              <summary>{missing ? t.howToInstall : t.howToLogIn}</summary>
              <AdapterHelp id={id} status={status} />
            </details>
          )}
          <button className="small" disabled={checking} onClick={onCheck}>
            {checking ? agentSetup.checking : t.recheck}
          </button>
        </>
      )}
    </li>
  );
}
