import { useEffect, useState } from 'react';
import type { AlertLevel } from '../shared/types.ts';
import { fetchAlertLevel, setAlertLevel } from './api.ts';
import { useAction } from './useAction.ts';

const LEVELS: Record<AlertLevel, string> = {
  all: 'Si me necesitan o responden',
  needed: 'Solo si me necesitan',
  never: 'Nunca',
};

export function Alerts({ roomId }: { roomId: string }) {
  const [level, setLevel] = useState<AlertLevel | null>(null);
  const { busy, problem, run } = useAction();

  useEffect(() => {
    let current = true;
    fetchAlertLevel(roomId).then(({ level }) => current && setLevel(level), () => {});
    return () => {
      current = false;
    };
  }, [roomId]);

  if (!level) return null;
  return (
    <section className="dialog-block" aria-labelledby="alerts-title">
      <h3 id="alerts-title">Avisos de Windows</h3>
      <label htmlFor="alert-level">Cuándo avisarte de esta sala</label>
      <select
        id="alert-level"
        value={level}
        disabled={busy}
        aria-describedby="alert-level-help"
        onChange={({ target }) => run(async () => setLevel((await setAlertLevel(roomId, target.value as AlertLevel)).level))}
      >
        {Object.entries(LEVELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <p id="alert-level-help" className="muted">
        Salen solo si la ventana de Salas no está al frente. «Solo si me necesitan» avisa cuando un agente te pide algo o
        quiere correr un comando. «Si me necesitan o responden» suma las respuestas, los errores y el tope de mensajes. Si
        no ves ninguno, revisá las notificaciones en la configuración de Windows.
      </p>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
