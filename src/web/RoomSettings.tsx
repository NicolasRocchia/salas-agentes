import { useState, type KeyboardEvent } from 'react';
import { MAX_MESSAGES_PER_ROUND, type Room, type RoomRules } from '../shared/types.ts';
import { Alerts } from './Alerts.tsx';
import { setRules, setSpokesperson } from './api.ts';
import { Dialog } from './Dialog.tsx';
import { isLinked } from './metasala.ts';
import { Repo } from './Repo.tsx';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

const RESPONDERS = ['mentioned', 'all'] as const satisfies readonly RoomRules['responders'][];

export function RoomSettings({ room, onClose }: { room: Room; onClose: () => void }) {
  const { roomSettings: t, actions } = useTexts();
  return (
    <Dialog titleId="settings-title" medium onClose={onClose}>
      <div className="dialog-head">
        <h2 id="settings-title">{t.title}</h2>
        <button className="small" onClick={onClose}>{actions.close}</button>
      </div>
      <Repo room={room} />
      <Rules key={room.rules.maxAgentMessagesPerRound} room={room} />
      {isLinked(room) && <Mesa room={room} />}
      <Alerts roomId={room.id} />
    </Dialog>
  );
}

// En una ventana chica, lo que aparece debajo del campo puede quedar fuera de la vista.
const reveal = (node: HTMLElement | null) => node?.scrollIntoView({ block: 'nearest' });

function Rules({ room }: { room: Room }) {
  const t = useTexts().roomSettings.rules;
  const { responders, maxAgentMessagesPerRound, unlimited } = room.rules;
  const [limit, setLimit] = useState(String(maxAgentMessagesPerRound));
  const { busy, problem, run } = useAction();

  const save = (changes: Partial<RoomRules>) => run(() => setRules(room.id, changes));

  const value = Number(limit);
  const valid = Number.isInteger(value) && value >= 1 && value <= MAX_MESSAGES_PER_ROUND;
  // Se dice mientras se escribe: al salir del campo, el aviso correría lo que está abajo justo cuando se lo está por apretar.
  const invalid = !unlimited && limit !== '' && !valid;
  const saveLimit = () => {
    if (limit === '') setLimit(String(maxAgentMessagesPerRound));
    else if (valid && value !== maxAgentMessagesPerRound) void save({ maxAgentMessagesPerRound: value });
  };

  return (
    <section className="dialog-block" aria-labelledby="rules-title">
      <h3 id="rules-title">{t.title}</h3>
      <label htmlFor="rule-responders">{t.responders}</label>
      <select
        id="rule-responders"
        value={responders}
        disabled={busy}
        onChange={(event) => save({ responders: event.target.value as RoomRules['responders'] })}
      >
        {RESPONDERS.map((id) => <option key={id} value={id}>{t.who[id]}</option>)}
      </select>
      <label htmlFor="rule-limit">{t.limit({ max: MAX_MESSAGES_PER_ROUND })}</label>
      <input
        id="rule-limit"
        type="number"
        min={1}
        max={MAX_MESSAGES_PER_ROUND}
        value={unlimited ? maxAgentMessagesPerRound : limit}
        disabled={unlimited}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? 'rule-limit-error' : undefined}
        onChange={(event) => setLimit(event.target.value)}
        onBlur={saveLimit}
        onKeyDown={(event: KeyboardEvent) => event.key === 'Enter' && saveLimit()}
      />
      {invalid && <p ref={reveal} id="rule-limit-error" className="error" role="alert">{t.limitInvalid({ max: MAX_MESSAGES_PER_ROUND, current: maxAgentMessagesPerRound })}</p>}
      <label className="rule-check">
        <input
          type="checkbox"
          checked={unlimited}
          disabled={busy}
          aria-describedby="rule-unlimited-help"
          onChange={(event) => save({ unlimited: event.target.checked })}
        />
        {t.unlimited}
      </label>
      <p id="rule-unlimited-help" className="muted">{t.unlimitedHelp}</p>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}

function Mesa({ room }: { room: Room }) {
  const { roomSettings, raiseActions } = useTexts();
  const t = roomSettings.mesa;
  const { unlimited, metasalaLiftsLimit } = room.rules;
  const { busy, problem, run } = useAction();
  const agents = room.participants.filter(({ adapter, guest }) => adapter !== 'human' && !guest);

  return (
    <section className="dialog-block" aria-labelledby="mesa-rules-title">
      <h3 id="mesa-rules-title">{t.title}</h3>
      <label htmlFor="mesa-spokesperson">{t.spokesperson}</label>
      <select
        id="mesa-spokesperson"
        value={room.spokesperson ?? ''}
        disabled={busy}
        aria-describedby="mesa-spokesperson-help"
        onChange={(event) => run(() => setSpokesperson(room.id, event.target.value || null))}
      >
        <option value="">{t.noSpokesperson}</option>
        {agents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
      <p id="mesa-spokesperson-help" className="muted">{t.spokespersonHelp({ send: raiseActions.send })}</p>
      <label className="rule-check">
        <input
          type="checkbox"
          checked={metasalaLiftsLimit}
          disabled={busy || unlimited}
          aria-describedby="rule-metasala-help"
          onChange={(event) => run(() => setRules(room.id, { metasalaLiftsLimit: event.target.checked }))}
        />
        {t.liftsLimit}
      </label>
      <p id="rule-metasala-help" className="muted">{t.liftsLimitHelp}</p>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
