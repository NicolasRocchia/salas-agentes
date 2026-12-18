import { useEffect, useRef, useState } from 'react';
import { ADAPTER_IDS, ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import { MCP_SERVER_NAME } from '../shared/network.ts';
import type { AdapterStatus, Room } from '../shared/types.ts';
import { openLocalChat, type ChatOptions } from './api.ts';
import { Command } from './Command.tsx';
import { CopyButton } from './CopyButton.tsx';
import { InvitationState } from './InvitationState.tsx';
import { isWaiting } from './invitation.ts';
import { useInvitation } from './useInvitation.ts';

const setupCommands = (url: string): Record<AdapterId, string> => ({
  'claude-code': `claude mcp add --scope user --transport http ${MCP_SERVER_NAME} ${url}`,
  codex: `codex mcp add ${MCP_SERVER_NAME} --url ${url}`,
});

const instructionsFor = (room: Room, url: string, code: string) =>
  `Entrá a la sala "${room.name}" (id: ${room.id}) con la tool room_join del servidor MCP "${MCP_SERVER_NAME}", que es Salas y corre en esta PC: ${url}
Pasale también invitation: "${code}".
Elegí un nombre corto según tu tarea, guardá la key que te devuelve sin publicarla y pasala en cada llamada. Leé con read, avisame en este chat que entraste y quedate escuchando con wait. En la sala, hablá cuando te convoquen.

Si todavía no tenés ese servidor, agregalo a tu configuración global sin tocar el resto. Usa HTTP y no lleva token. En muchos programas es así, aunque los nombres de los campos pueden cambiar:

${JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { url } } }, null, 2)}

Si no podés cambiar tu configuración, decime qué tengo que hacer. Si después no ves sus tools, pedime que abra un chat nuevo y te pegue esto otra vez.`;

interface NewChatProps {
  room: Room;
  options: ChatOptions;
  adapters: Record<AdapterId, AdapterStatus> | null;
  initial: AdapterId;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}

export function NewChat({ room, options, adapters, initial, busy, setBusy }: NewChatProps) {
  const [picked, setPicked] = useState<AdapterId | null>(null);
  const [problem, setProblem] = useState('');
  const { attempt, step, start, change, forget } = useInvitation(room.id, 'opened');
  const waiting = step !== null && isWaiting(step);
  const again = waiting && (problem !== '' || step === 'slow');
  const adapter = picked ?? initial;
  const { label } = ADAPTERS[adapter];
  const missing = adapters?.[adapter].ok === false;

  const open = async () => {
    setBusy(true);
    setProblem('');
    try {
      const started = await start();
      if (!started) return;
      await openLocalChat(room.id, adapter, started.clientId, started.ticket!.code, crypto.randomUUID());
      change(started.clientId, { startedAt: Date.now() });
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog-form">
      <p className="muted">
        Abre un chat nuevo en otra ventana e intenta conectarlo a esta sala. Vas a tener que dejarlo abierto. Usa una
        carpeta de Salas, no la de tu proyecto.
      </p>
      <label htmlFor="chat-program">Programa</label>
      <select
        id="chat-program"
        value={adapter}
        disabled={busy}
        onChange={(event) => {
          setPicked(event.target.value as AdapterId);
          forget();
          setProblem('');
        }}
      >
        {ADAPTER_IDS.map((id) => <option key={id} value={id}>{ADAPTERS[id].label}</option>)}
      </select>
      {missing && <p className="error" role="alert">{label} todavía no está listo. Mirá su tarjeta más arriba.</p>}
      {!options.canLaunch && <p>Para abrirlo desde acá, usá la app de Salas en Windows.</p>}
      <ReadsRepo room={room} />
      {problem && (attempt === null || waiting) && <p className="error" role="alert">{problem}</p>}
      <div className="row">
        <button
          className="secondary"
          disabled={busy || missing || !options.canLaunch || (attempt !== null && !again)}
          onClick={() => void open()}
        >
          {busy ? 'Abriendo…' : again ? 'Abrir otra vez' : 'Abrir ventana'}
        </button>
      </div>
      <InvitationState
        attempt={attempt}
        step={waiting && problem ? null : step}
        onAgain={() => {
          forget();
          setProblem('');
        }}
      />
    </div>
  );
}

function ReadsRepo({ room }: { room: Room }) {
  if (!room.repo) return null;
  return (
    <p className="muted">
      Va a poder leer el repo <strong>{room.repo.split(/[\\/]/).filter(Boolean).pop()}</strong>. Lo que lea se envía al
      proveedor de ese programa.
    </p>
  );
}

export function ExistingChat({ room, options }: { room: Room; options: ChatOptions }) {
  const { attempt, step, start, change, forget } = useInvitation(room.id, 'copied');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, [room.id]);
  const url = options.mcpUrl;
  if (!url) return <p>No hay una dirección local para conectarse.</p>;
  const waiting = step !== null && isWaiting(step);
  const text = attempt?.ticket ? instructionsFor(room, url, attempt.ticket.code) : '';

  const copy = async () => {
    setBusy(true);
    setProblem('');
    try {
      const started = await start();
      if (!started || !shown.current) return;
      const copied = await navigator.clipboard.writeText(instructionsFor(room, url, started.ticket!.code)).then(
        () => true,
        () => false,
      );
      const again = attempt?.clientId === started.clientId && attempt.copy !== 'pending';
      change(started.clientId, { copy: !copied ? 'failed' : again ? 'again' : 'done', startedAt: Date.now() });
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="muted">
        Copiá la invitación y pegala en el chat que usás en esta PC. Lo invita a <strong>{room.name}</strong>.
      </p>
      <ReadsRepo room={room} />
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="row">
        <button className="secondary" disabled={busy || (attempt !== null && !waiting)} onClick={() => void copy()}>
          {waiting && attempt?.copy !== 'pending' ? 'Copiar otra vez' : 'Copiar invitación'}
        </button>
      </div>
      <InvitationState attempt={attempt} step={step} onAgain={forget} />
      {waiting && attempt?.copy === 'failed' && <textarea className="invitation-text mono" readOnly rows={6} value={text} />}
      <p className="muted">Si tu chat no ve a Salas, abrí uno nuevo y pegá la invitación otra vez.</p>
      <p className="muted">Mantener ese chat escuchando puede consumir uso aunque no haya mensajes.</p>
      <details>
        <summary>¿Primera vez?</summary>
        <p className="muted">
          Antes hay que conectar tu programa a Salas una sola vez. Abrí PowerShell desde el menú Inicio, pegá el comando
          de tu programa y apretá Enter. Después abrí un chat nuevo.
        </p>
        {ADAPTER_IDS.map((id) => {
          const command = setupCommands(options.mcpUrl!)[id];
          const { label } = ADAPTERS[id];
          return (
            <div key={id} className="setup-command">
              <span>{label}</span>
              <Command text={command} />
              <CopyButton text={command} label="Copiar" title={`Copiar el comando de ${label}`} small />
            </div>
          );
        })}
      </details>
    </>
  );
}
