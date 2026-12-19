import { useEffect, useState } from 'react';
import type { AlertLevel } from '../shared/types.ts';
import { fetchAlertLevel, setAlertLevel } from './api.ts';
import { Fold } from './Fold.tsx';
import { useAction } from './useAction.ts';

const LEVELS: Record<AlertLevel, { label: string; summary: string }> = {
  all: { label: 'Si me necesitan o responden', summary: 'todos' },
  needed: { label: 'Solo si me necesitan', summary: 'solo si me necesitan' },
  never: { label: 'Nunca', summary: 'nunca' },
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
    <Fold id="alerts-fold" title="Avisos de Windows" summary={LEVELS[level].summary}>
      <label htmlFor="alert-level">Cuándo avisarte de esta sala</label>
      <select
        id="alert-level"
        value={level}
        disabled={busy}
        aria-describedby="alert-level-help"
        onChange={({ target }) => run(async () => setLevel((await setAlertLevel(roomId, target.value as AlertLevel)).level))}
      >
        {Object.entries(LEVELS).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <p id="alert-level-help" className="muted">
        Salen solo si la ventana de Salas no está al frente. «Si me necesitan» es cuando un agente te pide algo o quiere
        correr un comando. Las respuestas, los errores y el tope de mensajes avisan solo con la primera opción. Si no ves
        ninguno, revisá las notificaciones en la configuración de Windows.
      </p>
      {problem && <p className="error" role="alert">{problem}</p>}
    </Fold>
  );
}
