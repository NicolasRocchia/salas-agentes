import { useState, type FormEvent } from 'react';
import { ADAPTER_IDS, ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import type { Room } from '../shared/types.ts';
import { AgentSetup, type AdapterStates } from './AgentSetup.tsx';
import { createRoom } from './api.ts';
import { Glyph } from './Glyph.tsx';
import { Rich } from './Rich.tsx';
import { useTexts } from './useTexts.ts';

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
  const texts = useTexts();
  const t = texts.welcome;
  const [name, setName] = useState(t.firstRoom);
  const [states, setStates] = useState<AdapterStates | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const adapter = trial?.adapter ?? readyAdapter(states);
  const agent = adapter && ADAPTERS[adapter].agentName;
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
      <div className="welcome-story">
        <h1 id="welcome-title">{t.title}</h1>
        <p>{t.intro}</p>
        <ol>
          <li>{t.story.you}</li>
          <li className="claude"><span><Rich parts={t.story.does.parts({ agent: <b>{ADAPTERS['claude-code'].agentName}</b> })} /></span></li>
          <li className="codex"><span><Rich parts={t.story.reviews.parts({ agent: <b>{ADAPTERS.codex.agentName}</b> })} /></span></li>
          <li className="turn"><Glyph kind="turn" /><span><Rich parts={t.story.decide.parts({ turn: <b>{texts.inbox.title}</b> })} /></span></li>
        </ol>
      </div>
      <div className="welcome-steps">
        <h2>{t.agentStep}</h2>
        <AgentSetup onStates={setStates} />
        <h2>{t.roomStep}</h2>
        <form className="welcome-form" onSubmit={submit}>
          <label htmlFor="first-room-name">{texts.rooms.name}</label>
          <input
            id="first-room-name"
            maxLength={80}
            disabled={locked}
            value={trial?.name ?? name}
            onChange={(event) => setName(event.target.value)}
          />
          <div className="row">
            <button type={adapter ? 'submit' : 'button'} className="primary" disabled={!adapter || !name.trim() || busy || trial?.working}>
              {trial?.working ? t.creating : trial ? t.retry : agent ? t.tryNowWith({ agent }) : t.tryNow}
            </button>
            <button
              type={adapter ? 'button' : 'submit'}
              className="plain"
              disabled={!name.trim() || locked}
              onClick={adapter ? createEmpty : undefined}
            >
              {t.createEmpty}
            </button>
          </div>
          {(failed || problem) && (
            <p className="error" role="alert">{failed ? texts.rooms.createFailed : problem}</p>
          )}
        </form>
        <p className="muted">{agent ? t.tryNowHelp({ tryNow: t.tryNow, agent }) : t.noAgentHelp}</p>
      </div>
    </section>
  );
}
