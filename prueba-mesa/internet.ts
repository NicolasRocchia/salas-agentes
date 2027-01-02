// Una punta de la prueba por internet, cada una en una máquina: node prueba-mesa/internet.ts <anfitriona|mudanza|invitada> <carpeta de datos>
import { execFileSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { setTimeout as sleep } from 'node:timers/promises';
import { arrived, Pc, took, type Said } from './proceso.ts';

const [part, dataDir] = process.argv.slice(2) as ['anfitriona' | 'mudanza' | 'invitada', string];
const LONG_MS = 9 * 60_000;
const opened = Date.now();
const clock = (at: number) => `${((at - opened) / 1000).toFixed(1).padStart(6)} s`;
const title = (text: string) => console.log(`\n${clock(Date.now())}  == ${text}`);
const note = (what: string, value: string) => console.log(`${clock(Date.now())}  ${what}: ${value}`);
const tell = ({ at, role: _role, what, ...more }: Said) => {
  if (what !== 'llegó') console.log(`${clock(at)}    ${what} ${JSON.stringify(more)}`);
};

const pc = new Pc(part === 'invitada' ? 'invitada' : 'anfitriona', {}, dataDir, tell);

// Cuánto fue lo más largo que se estuvo sin recibir nada. La otra sala manda un mensaje cada cuatro segundos.
function longestGap(since: number): string {
  const times = [since, ...pc.log.filter((said) => said.at >= since && arrived(said)).map(({ at }) => at), Date.now()];
  return `${(Math.max(...times.slice(1).map((at, index) => at - times[index]!)) / 1000).toFixed(1)} s`;
}

// Estos cortes cambian el firewall de la máquina entera: solo en una de GitHub, que se descarta al terminar.
if (part === 'anfitriona' && process.env.GITHUB_ACTIONS !== 'true') throw new Error('Esta parte solo corre en GitHub.');
const powershell = (command: string) => void execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; ${command}`], { stdio: ['ignore', 'ignore', 'inherit'] });
const RULE = 'prueba-mesa';
const block = (only = '') => powershell(`New-NetFirewallRule -DisplayName ${RULE} -Direction Outbound -Action Block -Program '${process.execPath}' ${only} | Out-Null; New-NetFirewallRule -DisplayName ${RULE} -Direction Inbound -Action Block -Program '${process.execPath}' ${only.replaceAll('RemotePort', 'LocalPort')} | Out-Null`);
const unblock = () => powershell(`Remove-NetFirewallRule -DisplayName ${RULE}`);

// Lo consulta este mismo programa, que es al que se le corta la red.
async function reaches(kind: 'web' | 'udp'): Promise<boolean> {
  if (kind === 'web') return fetch('https://www.iana.org/', { signal: AbortSignal.timeout(4000) }).then(() => true, () => false);
  // Una consulta de hora a un servidor público: va por UDP y por un puerto que no es el del DNS.
  const socket = createSocket('udp4');
  const answer = new Promise<boolean>((done) => {
    socket.once('message', () => done(true));
    socket.once('error', () => done(false));
    setTimeout(() => done(false), 3000);
  });
  socket.send(Buffer.concat([Buffer.from([0x1b]), Buffer.alloc(47)]), 123, 'time.cloudflare.com', (error) => error && socket.emit('error', error));
  return answer.finally(() => socket.close());
}

async function comesBack(since: number, what: string): Promise<void> {
  note(what, took(since, await pc.until(since, arrived)));
}

async function asHost(): Promise<void> {
  powershell('Set-NetFirewallProfile -Profile Domain,Public,Private -Enabled True -DefaultInboundAction Allow -DefaultOutboundAction Allow');
  note('con el firewall prendido, ¿hay red?', `web ${await reaches('web')} · UDP ${await reaches('udp')}`);
  title('Abre la mesa y espera a la otra sala');
  const up = pc.open();
  if (!(await pc.until(up, arrived, LONG_MS))) throw new Error('La otra sala no llegó.');
  await sleep(20_000);

  title('Cierra Salas y la vuelve a abrir');
  let since = Date.now();
  pc.order('salir');
  await pc.until(since, ({ what }) => what === 'cerró');
  await comesBack(pc.open(), 'desde que se abrió, primer mensaje de la otra sala');
  await sleep(12_000);

  title('Se corta de golpe y la vuelve a abrir');
  pc.kill();
  await sleep(2000);
  await comesBack(pc.open(), 'desde que se abrió, primer mensaje de la otra sala');
  await sleep(12_000);

  title('Se queda sin red 40 segundos, con Salas abierta');
  block();
  note('¿hay red?', `web ${await reaches('web')} · UDP ${await reaches('udp')}`);
  await sleep(33_000);
  unblock();
  since = Date.now();
  await comesBack(since, 'desde que volvió la red, primer mensaje de la otra sala');
  await sleep(12_000);

  title('Red que no deja pasar UDP, con la mesa abierta');
  await sleep(45_000);
  since = Date.now();
  block("-Protocol UDP -RemotePort '1-52','54-65535'");
  note('¿hay red?', `web ${await reaches('web')} · UDP ${await reaches('udp')}`);
  await sleep(45_000);
  note('lo más largo sin recibir nada', longestGap(since));

  title('La misma red, abriendo Salas de cero');
  since = Date.now();
  pc.order('salir');
  await pc.until(since, ({ what }) => what === 'cerró');
  await comesBack(pc.open(), 'desde que se abrió, primer mensaje de la otra sala');
  await sleep(12_000);
  unblock();
  since = Date.now();
  await sleep(20_000);

  title('Cierra para seguir en otra máquina');
  pc.order('salir');
  await pc.until(since, ({ what }) => what === 'cerró');
}

async function asMoved(): Promise<void> {
  title('La misma sala, en otra máquina y otra red');
  const up = pc.open();
  await comesBack(up, 'desde que se abrió, primer mensaje de la otra sala');
  await sleep(25_000);
  pc.order('fin');
  await sleep(15_000);
  const since = Date.now();
  pc.order('salir');
  await pc.until(since, ({ what }) => what === 'cerró');
}

async function asGuest(): Promise<void> {
  title('Espera el código, entra y sigue hasta que la otra sala avise que terminó');
  const up = pc.open();
  const ended = await pc.until(up, ({ what, body }) => what === 'llegó' && body === 'anfitriona fin', 24 * 60_000);
  note('la otra sala avisó que terminó', String(ended !== null));
  pc.order('callar');
  await sleep(6000);
  const since = Date.now();
  pc.order('salir');
  await pc.until(since, ({ what }) => what === 'cerró', 20_000);
}

await { anfitriona: asHost, mudanza: asMoved, invitada: asGuest }[part]();
process.exit(0);
