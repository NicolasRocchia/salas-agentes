import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { AdapterId } from '../shared/adapters.ts';
import { findClaude } from './adapters/claude-code.ts';
import { findCodex } from './adapters/codex.ts';
import { allProgramDirs, locate } from './adapters/find-program.ts';
import { RequestError } from './errors.ts';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const MAX_AGE = 10 * 60_000;
const WAIT_SECONDS = 240;
const CALL_LIMIT_SECONDS = 300;
const run = promisify(execFile);

// Algoritmo de argv de Windows: los argumentos no pasan por un intérprete de comandos.
export const quoteWindowsArg = (arg: string) =>
  '"' + arg.replace(/(\\*)"/g, '$1$1\\\"').replace(/(\\+)$/, '$1$1') + '"';

const OPEN = `
$ErrorActionPreference = 'Stop'
try {
  $launchInfo = New-Object System.Diagnostics.ProcessStartInfo
  $launchInfo.FileName = $env:SALAS_LAUNCH_EXE
  $launchInfo.Arguments = $env:SALAS_LAUNCH_ARGS
  $launchInfo.WorkingDirectory = $env:SALAS_LAUNCH_DIR
  $launchInfo.UseShellExecute = $true
  Remove-Item Env:SALAS_LAUNCH_EXE,Env:SALAS_LAUNCH_ARGS,Env:SALAS_LAUNCH_DIR -ErrorAction SilentlyContinue
  Remove-Item Env:SALAS_TOKEN -ErrorAction SilentlyContinue
  $launched = [System.Diagnostics.Process]::Start($launchInfo)
  [Console]::Out.WriteLine($launched.Id)
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
`;

export function chatArguments(adapter: AdapterId, roomId: string, requestId: string, url: string, invitation?: string): string[] {
  if (!UUID.test(roomId) || !UUID.test(requestId)) throw new RequestError(400, 'Identificador inválido.');
  if (invitation !== undefined && !UUID.test(invitation)) throw new RequestError(400, 'Invitación inválida.');
  // Un nombre nuevo evita heredar headers o tokens de otro servidor configurado como salas.
  const server = 'salas_chat_' + requestId.replaceAll('-', '');
  const prompt = 'Entrá a la sala ' + roomId + ' mediante room_join del servidor ' + server +
    (invitation === undefined ? '' : ', pasando invitation=' + invitation) +
    '. Elegí un nombre corto, guardá la key sin publicarla, leé con read y quedate escuchando con wait y timeout ' + WAIT_SECONDS +
    ', acortándolo a los segundos que falten si una herramienta te dijo cuándo reintentar. Confirmá en este chat que entraste; hablá en la sala solo cuando te convoquen.';
  if (adapter === 'claude-code') {
    return ['--mcp-config', JSON.stringify({ mcpServers: { [server]: { type: 'http', url, timeout: CALL_LIMIT_SECONDS * 1000 } } }),
      '--allowedTools', 'mcp__' + server, '--strict-mcp-config', prompt];
  }
  return ['-c', 'mcp_servers.' + server + '.url=' + JSON.stringify(url),
    '-c', 'mcp_servers.' + server + '.tool_timeout_sec=' + CALL_LIMIT_SECONDS,
    '-c', 'mcp_servers.' + server + '.default_tools_approval_mode="approve"', prompt];
}

export type OpenChat = (adapter: AdapterId, roomId: string, requestId: string, invitation?: string, beforeLaunch?: () => void) => Promise<{ requested: true }>;

export interface ChatLauncherIO {
  findProgram: (adapter: AdapterId) => Promise<{ command: string; prefix: readonly string[] } | null>;
  programDirs: () => Promise<string[]>;
  execute: (file: string, args: string[], options: { env: NodeJS.ProcessEnv; windowsHide: boolean; timeout: number; maxBuffer: number }) => Promise<unknown>;
}

const nativeIO: ChatLauncherIO = {
  findProgram: (adapter) => locate(adapter === 'claude-code' ? findClaude : findCodex),
  programDirs: allProgramDirs,
  execute: run,
};

export function createChatLauncher(directory: string, mcpUrl: string, io: ChatLauncherIO = nativeIO): OpenChat {
  const endpoint = new URL(mcpUrl);
  if (endpoint.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(endpoint.hostname) ||
      endpoint.pathname !== '/mcp' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('El chat local requiere la entrada MCP local de Salas.');
  }
  const attempts = new Map<string, { signature: string; at: number; result: Promise<{ requested: true }> }>();
  return (adapter, roomId, requestId, invitation, beforeLaunch) => {
    const now = Date.now();
    for (const [id, value] of attempts) if (now - value.at > MAX_AGE) attempts.delete(id);
    const signature = JSON.stringify([adapter, roomId, invitation ?? null]);
    const old = attempts.get(requestId);
    if (old) {
      if (old.signature !== signature) throw new RequestError(409, 'Ese intento corresponde a otro chat.');
      return old.result;
    }
    if (attempts.size >= 256) throw new RequestError(429, 'Hay demasiadas aperturas recientes. Esperá un momento.');
    let launching = false;
    const result = (async (): Promise<{ requested: true }> => {
      if (process.platform !== 'win32') throw new RequestError(409, 'Esta apertura está disponible en Windows.');
      const program = await io.findProgram(adapter);
      if (!program) throw new RequestError(409, 'No encontré el programa. Instalalo y volvé a intentar.');
      const args = chatArguments(adapter, roomId, requestId, mcpUrl, invitation);
      mkdirSync(directory, { recursive: true });
      const env = { ...process.env };
      for (const name of Object.keys(env)) {
        if (/^(PATH|SALAS_TOKEN|SALAS_LAUNCH_EXE|SALAS_LAUNCH_ARGS|SALAS_LAUNCH_DIR)$/i.test(name)) delete env[name];
      }
      env.Path = (await io.programDirs()).join(';');
      env.SALAS_LAUNCH_EXE = program.command;
      env.SALAS_LAUNCH_ARGS = [...program.prefix, ...args].map(quoteWindowsArg).join(' ');
      env.SALAS_LAUNCH_DIR = directory;
      const powershell = join(process.env.SystemRoot ?? 'C:\\Windows',
        'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      // Buscar el programa y su PATH fue asíncrono: el agente pudo entrar mientras tanto.
      beforeLaunch?.();
      try {
        launching = true;
        await io.execute(powershell, ['-NoProfile', '-NonInteractive', '-Command', OPEN],
          { env, windowsHide: true, timeout: 15_000, maxBuffer: 32_768 });
      } catch {
        throw new RequestError(409, 'No pude confirmar que se abrió. Fijate si ya está la terminal. Si no, cerrá esta ventana y volvé a intentar.');
      }
      return { requested: true };
    })();
    attempts.set(requestId, { signature, at: now, result });
    void result.catch(() => { if (!launching) attempts.delete(requestId); });
    return result;
  };
}
