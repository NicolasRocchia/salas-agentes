import { useEffect, useState } from 'react';
import type { Room } from '../shared/types.ts';

const FEEDBACK_MS = 2000;

const invitation = (room: Room) =>
  `Entrá a la sala "${room.name}" con la tool room_join del servidor MCP "salas" (id: ${room.id}). ` +
  'Leé con read, respondé con send y quedate escuchando con wait hasta que te avise.';

export function InviteButton({ room }: { room: Room }) {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invitation(room));
      setResult('copied');
    } catch {
      setResult('failed');
    }
  };

  return (
    <button className="secondary" onClick={copy} title="Copia un mensaje para pegarle a un agente ya conectado">
      <span aria-live="polite">
        {result === 'copied' ? 'Copiada' : result === 'failed' ? 'No se pudo copiar' : 'Copiar invitación'}
      </span>
    </button>
  );
}
