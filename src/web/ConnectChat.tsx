import { useCallback, useEffect, useRef, useState } from 'react';
import { ADAPTER_IDS, ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import type { ProgramConnection } from '../shared/connections.ts';
import { MCP_SERVER_NAME } from '../shared/network.ts';
import type { AdapterStatus, Room } from '../shared/types.ts';
import { openLocalChat, type ChatOptions } from './api.ts';
import { canShorten, canWaitLonger } from './connectionText.ts';
import { InvitationState } from './InvitationState.tsx';
import { isWaiting } from './invitation.ts';
import { invitationText } from './invitationText.ts';
import { ProgramConnections } from './ProgramConnections.tsx';
import { useInvitation } from './useInvitation.ts';
import { useProblem } from './useProblem.ts';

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
  const [problem, setProblem] = useProblem();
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
      setProblem({ error });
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
  const [problem, setProblem] = useProblem();
  const [connections, setConnections] = useState<Partial<Record<AdapterId, ProgramConnection | null>>>({});
  const [program, setProgram] = useState<AdapterId | ''>('');
  const noteState = useCallback(
    (adapter: AdapterId, state: ProgramConnection | null) => setConnections((current) => ({ ...current, [adapter]: state })),
    [],
  );
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, [room.id]);
  const url = options.mcpUrl;
  const target = { name: MCP_SERVER_NAME, url: url ?? '' };
  const configured = ADAPTER_IDS.filter((adapter) => canShorten(connections[adapter]));
  const chosen = program && configured.includes(program) ? program : '';
  const textFor = (code: string) => invitationText({ room, target, code, short: chosen !== '', longWait: chosen !== '' && canWaitLonger(chosen, connections[chosen]) });
  const latestTextFor = useRef(textFor);
  latestTextFor.current = textFor;
  if (!url) return <p>No hay una dirección local para conectarse.</p>;
  const waiting = step !== null && isWaiting(step);
  const text = attempt?.ticket ? textFor(attempt.ticket.code) : '';

  const copy = async () => {
    setBusy(true);
    setProblem('');
    try {
      const started = await start();
      if (!started || !shown.current) return;
      const copied = await navigator.clipboard.writeText(latestTextFor.current(started.ticket!.code)).then(
        () => true,
        () => false,
      );
      const again = attempt?.clientId === started.clientId && attempt.copy !== 'pending';
      change(started.clientId, { copy: !copied ? 'failed' : again ? 'again' : 'done', startedAt: Date.now() });
    } catch (error) {
      setProblem({ error });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="muted">
        Copiá la invitación y pegala en el chat que usás en esta PC. Lo invita a <strong>{room.name}</strong>.
      </p>
      <ProgramConnections target={target} canConnect={options.canConnect} onState={noteState} />
      <ReadsRepo room={room} />
      {configured.length > 0 && (
        <>
          <label htmlFor="invitation-program">¿Dónde la vas a pegar?</label>
          <select id="invitation-program" value={chosen} onChange={(event) => setProgram(event.target.value as AdapterId | '')}>
            <option value="">En otro programa</option>
            {configured.map((id) => <option key={id} value={id}>{ADAPTERS[id].label}</option>)}
          </select>
        </>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="row">
        <button className="secondary" disabled={busy || (attempt !== null && !waiting)} onClick={() => void copy()}>
          {waiting && attempt?.copy !== 'pending' ? 'Copiar otra vez' : 'Copiar invitación'}
        </button>
      </div>
      <InvitationState attempt={attempt} step={step} onAgain={forget} />
      {waiting && attempt?.copy === 'failed' && <textarea className="invitation-text mono" readOnly rows={6} value={text} />}
      <p className="muted">Si tu chat no ve a Salas, abrí uno nuevo y pegá la invitación otra vez.</p>
      <p className="muted">
        Con un Claude Code actualizado, en la terminal o en su app, escuchar no gasta uso mientras nadie lo llame. En
        los demás casos puede gastar aunque no haya mensajes.
      </p>
    </>
  );
}
