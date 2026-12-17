import { useEffect, useRef, useState } from 'react';
import { ADAPTER_IDS, ADAPTERS, type AdapterId } from '../shared/adapters.ts';
import type { Room } from '../shared/types.ts';
import { fetchChatOptions, openLocalChat, type ChatOptions } from './api.ts';
import { Command } from './Command.tsx';
import { CopyButton } from './CopyButton.tsx';

const setupCommands = (url: string): Record<AdapterId, string> => ({
  'claude-code': `claude mcp add --scope user --transport http salas ${url}`,
  codex: `codex mcp add salas --url ${url}`,
});

const instructionsFor = (room: Room, url: string) =>
  `Entrá a la sala "${room.name}" (id: ${room.id}) con la tool room_join del servidor MCP de Salas, que corre en esta PC: ${url}
Elegí un nombre corto según tu tarea, guardá la key que te devuelve sin publicarla y pasala en cada llamada. Leé con read, avisame en este chat que entraste y quedate escuchando con wait. En la sala, hablá cuando te convoquen.

Si todavía no tenés ese servidor, agregalo a tu configuración global sin tocar el resto. Usa HTTP y no lleva token. En muchos programas es así, aunque los nombres de los campos pueden cambiar:

${JSON.stringify({ mcpServers: { salas: { url } } }, null, 2)}

Si no podés cambiar tu configuración, decime qué tengo que hacer. Si después no ves sus tools, pedime que abra un chat nuevo y te pegue esto otra vez.`;

interface Pending {
  busy: boolean;
  setBusy: (busy: boolean) => void;
}

export function ConnectChat({ room, mode, ...pending }: { room: Room; mode: 'new' | 'existing' } & Pending) {
  const [options, setOptions] = useState<ChatOptions | null>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    fetchChatOptions().then(setOptions, () =>
      setProblem('No pude consultar la conexión. Cerrá y volvé a abrir esta ventana.'),
    );
  }, []);

  if (problem) return <p className="error" role="alert">{problem}</p>;
  if (!options) return <p className="muted" role="status">Consultando conexión…</p>;
  return mode === 'new' ? <NewChat room={room} options={options} {...pending} /> : <ExistingChat room={room} options={options} />;
}

function NewChat({ room, options, busy, setBusy }: { room: Room; options: ChatOptions } & Pending) {
  const [adapter, setAdapter] = useState<AdapterId>('claude-code');
  const [opened, setOpened] = useState(false);
  const [problem, setProblem] = useState('');
  const requestId = useRef(crypto.randomUUID());

  const open = async () => {
    setBusy(true);
    setProblem('');
    try {
      await openLocalChat(room.id, adapter, requestId.current);
      setOpened(true);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h3>Abrir un chat conectado</h3>
      <p className="muted">Se abre en una terminal, en una carpeta de Salas y no en tu repo. Lo manejás vos, con los permisos de siempre.</p>
      <label htmlFor="chat-program">Programa</label>
      <select
        id="chat-program"
        value={adapter}
        disabled={busy}
        onChange={(event) => {
          setAdapter(event.target.value as AdapterId);
          requestId.current = crypto.randomUUID();
          setOpened(false);
          setProblem('');
        }}
      >
        {ADAPTER_IDS.map((id) => <option key={id} value={id}>{ADAPTERS[id].label}</option>)}
      </select>
      {!options.canLaunch && <p>Para abrirlo desde acá, usá la app de Salas en Windows.</p>}
      {opened && (
        <p role="status">
          Pedí que se abra. El agente aparece en la sala cuando entra. La primera vez puede preguntarte si confiás en la carpeta o pedirte iniciar sesión.
        </p>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="row">
        <button className="primary" disabled={busy || opened || !options.canLaunch} onClick={() => void open()}>
          {busy ? 'Abriendo…' : 'Abrir chat'}
        </button>
      </div>
    </>
  );
}

function ExistingChat({ room, options }: { room: Room; options: ChatOptions }) {
  if (!options.mcpUrl) return <p>No hay una dirección local para conectarse.</p>;
  return (
    <>
      <h3>Traer un chat que ya uso</h3>
      <p className="muted">
        Pegale este texto a tu chat: explica cómo conectarse y lo invita a <strong>{room.name}</strong>. Conserva lo que
        venían hablando. Tiene que correr en esta PC y aceptar servidores MCP por HTTP.
      </p>
      <div className="row">
        <CopyButton text={instructionsFor(room, options.mcpUrl)} label="Copiar texto" />
      </div>
      <details>
        <summary>¿Es la primera vez con Claude Code o Codex?</summary>
        <p className="muted">Corré el comando una sola vez en una terminal y abrí un chat nuevo.</p>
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
