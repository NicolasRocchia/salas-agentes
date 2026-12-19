import { useState, type KeyboardEvent } from 'react';
import { MAX_MESSAGES_PER_ROUND, type Room, type RoomRules } from '../shared/types.ts';
import { Alerts } from './Alerts.tsx';
import { setRules } from './api.ts';
import { Dialog } from './Dialog.tsx';
import { Repo } from './Repo.tsx';
import { useAction } from './useAction.ts';

export function RoomSettings({ room, onClose }: { room: Room; onClose: () => void }) {
  return (
    <Dialog titleId="settings-title" medium onClose={onClose}>
      <div className="dialog-head">
        <h2 id="settings-title">Ajustes de la sala</h2>
        <button className="small" onClick={onClose}>Cerrar</button>
      </div>
      <Repo room={room} />
      <Rules key={room.rules.maxAgentMessagesPerRound} room={room} />
      <Alerts roomId={room.id} />
    </Dialog>
  );
}

function Rules({ room }: { room: Room }) {
  const { responders, maxAgentMessagesPerRound, unlimited } = room.rules;
  const [limit, setLimit] = useState(String(maxAgentMessagesPerRound));
  const { busy, problem, run } = useAction();

  const save = (changes: Partial<RoomRules>) => run(() => setRules(room.id, changes));

  const saveLimit = () => {
    const value = Number(limit);
    if (Number.isInteger(value) && value >= 1 && value <= MAX_MESSAGES_PER_ROUND) {
      if (value !== maxAgentMessagesPerRound) void save({ maxAgentMessagesPerRound: value });
    } else setLimit(String(maxAgentMessagesPerRound));
  };

  return (
    <section className="dialog-block" aria-labelledby="rules-title">
      <h3 id="rules-title">Reglas</h3>
      <label htmlFor="rule-responders">Quién responde</label>
      <select
        id="rule-responders"
        value={responders}
        disabled={busy}
        onChange={(event) => save({ responders: event.target.value as RoomRules['responders'] })}
      >
        <option value="mentioned">Solo el mencionado</option>
        <option value="all">Todos, aunque mencione a alguien</option>
      </select>
      <label htmlFor="rule-limit">Máximo de mensajes entre todos los agentes antes de esperarte (1 a {MAX_MESSAGES_PER_ROUND})</label>
      <input
        id="rule-limit"
        type="number"
        min={1}
        max={MAX_MESSAGES_PER_ROUND}
        value={limit}
        disabled={unlimited}
        onChange={(event) => setLimit(event.target.value)}
        onBlur={saveLimit}
        onKeyDown={(event: KeyboardEvent) => event.key === 'Enter' && saveLimit()}
      />
      <label className="rule-check">
        <input
          type="checkbox"
          checked={unlimited}
          disabled={busy}
          aria-describedby="rule-unlimited-help"
          onChange={(event) => save({ unlimited: event.target.checked })}
        />
        Sin tope
      </label>
      <p id="rule-unlimited-help" className="muted">
        Sin tope, los agentes siguen hasta que pauses o detengas, aunque se pasen la palabra en círculo. Si uno conectado por
        su cuenta gasta su cupo para leer o editar, se le renueva solo, salvo con la sala en pausa o detenida, o con ese agente
        en silencio.
      </p>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
