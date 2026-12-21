import { useState, type KeyboardEvent } from 'react';
import { MAX_MESSAGES_PER_ROUND, type Room, type RoomRules } from '../shared/types.ts';
import { Alerts } from './Alerts.tsx';
import { setRules, setSpokesperson } from './api.ts';
import { Dialog } from './Dialog.tsx';
import { isLinked } from './metasala.ts';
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
      {isLinked(room) && <Mesa room={room} />}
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
        Los agentes siguen hasta que pauses o detengas, aunque se pasen la palabra en círculo. A los que se conectaron por su
        cuenta también se les renueva solo el cupo: cuánto pueden leer y editar antes de esperarte.
      </p>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}

function Mesa({ room }: { room: Room }) {
  const { unlimited, metasalaLiftsLimit } = room.rules;
  const { busy, problem, run } = useAction();
  const agents = room.participants.filter(({ adapter, guest }) => adapter !== 'human' && !guest);

  return (
    <section className="dialog-block" aria-labelledby="mesa-rules-title">
      <h3 id="mesa-rules-title">Mesa</h3>
      <label htmlFor="mesa-spokesperson">Vocero: qué agente propone textos para la mesa</label>
      <select
        id="mesa-spokesperson"
        value={room.spokesperson ?? ''}
        disabled={busy}
        aria-describedby="mesa-spokesperson-help"
        onChange={(event) => run(() => setSpokesperson(room.id, event.target.value || null))}
      >
        <option value="">Nadie: solo escribís vos</option>
        {agents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
      <p id="mesa-spokesperson-help" className="muted">
        El vocero propone un texto y te queda en la sala, con el botón «Enviar». Nada sube a la mesa sin que lo mandes vos.
      </p>
      <label className="rule-check">
        <input
          type="checkbox"
          checked={metasalaLiftsLimit}
          disabled={busy || unlimited}
          aria-describedby="rule-metasala-help"
          onChange={(event) => run(() => setRules(room.id, { metasalaLiftsLimit: event.target.checked }))}
        />
        Responder a la mesa aunque la ronda esté llena
      </label>
      <p id="rule-metasala-help" className="muted">
        Cada mensaje que baja de la mesa vuelve a abrir lugar para tus agentes. Si no, esperan a que escribas. Otra sala les
        puede dar la palabra hasta 3 veces antes de tu próximo mensaje.
      </p>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
