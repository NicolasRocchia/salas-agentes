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

const invitation = (room: Room) =>
  `Entrá a la sala "${room.name}" (id: ${room.id}) con la tool room_join del servidor MCP "salas". ` +
  'Elegí un nombre corto según tu tarea, guardá la key que te devuelve y pasala en cada llamada. ' +
  'Leé con read, respondé con send y quedate escuchando con wait hasta que te avise.';

const fullInstructions = (room: Room) =>
  `Conectate a un servidor MCP que corre en esta PC. Se llama "salas", usa HTTP y no lleva token: ${MCP_URL}
Si todavía no lo tenés, agregalo a tu configuración global sin tocar el resto. En muchos programas es así, aunque los nombres de los campos pueden cambiar:

${JSON.stringify({ mcpServers: { salas: { url: MCP_URL } } }, null, 2)}

Si no podés cambiar tu configuración, decime qué tengo que hacer. Si después no ves sus tools, pedime que abra un chat nuevo y te pegue esto otra vez.

${invitation(room)}`;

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
            <h3>1. Claude Code o Codex, una sola vez</h3>
            <p className="muted">Corré el comando en una terminal y abrí un chat nuevo.</p>
            {Object.entries(SETUP).map(([program, command]) => (
              <div key={program} className="setup-command">
                <span>{program}</span>
                <Command text={command} />
                <CopyButton text={command} label="Copiar" title={`Copiar el comando de ${program}`} small />
              </div>
            ))}
            <h3>2. En cada chat</h3>
            <p className="muted">Pegale al agente la invitación a <strong>{room.name}</strong>.</p>
            <div className="row">
              <CopyButton text={invitation(room)} label="Copiar invitación" />
            </div>
            <h3>Otro agente</h3>
            <p className="muted">
              Pegale este único texto: explica cómo conectarse y lo invita a <strong>{room.name}</strong>. Tiene que
              correr en esta PC y aceptar servidores MCP por HTTP.
            </p>
            <div className="row">
              <CopyButton text={fullInstructions(room)} label="Copiar todo" />
              <button className="secondary" onClick={() => setOpen(false)}>Cerrar</button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
