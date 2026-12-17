import { useState } from 'react';
import { HOST, PORT } from '../shared/network.ts';
import type { Room } from '../shared/types.ts';
import { Command } from './Command.tsx';
import { CopyButton } from './CopyButton.tsx';
import { Dialog } from './Dialog.tsx';

const MCP_URL = `http://${HOST}:${PORT}/mcp`;
const SETUP = {
  'Claude Code': `claude mcp add --scope user --transport http salas ${MCP_URL}`,
  Codex: `codex mcp add salas --url ${MCP_URL}`,
};
const OTHER_SETUP = {
  Dirección: MCP_URL,
  'Configuración en JSON': JSON.stringify({ mcpServers: { salas: { url: MCP_URL } } }, null, 2),
};

const invitation = (room: Room) =>
  `Entrá a la sala "${room.name}" (id: ${room.id}) con la tool room_join del servidor MCP "salas". ` +
  'Elegí un nombre corto según tu tarea, guardá la key que te devuelve y pasala en cada llamada. ' +
  'Leé con read, respondé con send y quedate escuchando con wait hasta que te avise.';

export function ConnectChat({ room }: { room: Room }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button className="secondary" onClick={() => setOpen(true)}>Conectar un chat</button>
      {open && (
        <Dialog titleId="connect-chat-title" onClose={() => setOpen(false)}>
          <div className="dialog-form">
            <h2 id="connect-chat-title">Conectar un chat abierto</h2>
            <p className="muted">
              El agente elige su nombre y entra solo. La app no lo despierta: responde mientras su chat siga escuchando.
            </p>
            <h3>1. Una sola vez por programa</h3>
            <p className="muted">Corré el comando en una terminal y abrí un chat nuevo.</p>
            <SetupList setup={SETUP} />
            <h4>Otro programa</h4>
            <p className="muted">
              Sirve cualquiera que corra en esta PC y acepte servidores MCP por HTTP. No lleva token. Los nombres de los
              campos del JSON pueden cambiar según el programa.
            </p>
            <SetupList setup={OTHER_SETUP} />
            <h3>2. En cada chat</h3>
            <p className="muted">Pegale esta invitación al agente.</p>
            <div className="row">
              <CopyButton text={invitation(room)} label="Copiar invitación" />
              <button className="secondary" onClick={() => setOpen(false)}>Cerrar</button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

function SetupList({ setup }: { setup: Record<string, string> }) {
  return Object.entries(setup).map(([name, text]) => (
    <div key={name} className="setup-command">
      <span>{name}</span>
      <Command text={text} />
      <CopyButton text={text} label="Copiar" title={`Copiar: ${name}`} small />
    </div>
  ));
}
