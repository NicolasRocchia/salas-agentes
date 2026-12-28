import { useEffect, useState } from 'react';
import { ALERT_LEVELS, type AlertLevel } from '../shared/types.ts';
import { fetchAlertLevel, setAlertLevel } from './api.ts';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

export function Alerts({ roomId }: { roomId: string }) {
  const { alerts: t } = useTexts();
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
      <h3 id="alerts-title">{t.title}</h3>
      <label htmlFor="alert-level">{t.level}</label>
      <select
        id="alert-level"
        value={level}
        disabled={busy}
        aria-describedby="alert-level-help"
        onChange={({ target }) => run(async () => setLevel((await setAlertLevel(roomId, target.value as AlertLevel)).level))}
      >
        {ALERT_LEVELS.map((id) => <option key={id} value={id}>{t.levels[id]}</option>)}
      </select>
      <p id="alert-level-help" className="muted">{t.help({ needed: t.levels.needed, all: t.levels.all })}</p>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
