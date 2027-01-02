// Una PC con Salas, en un proceso: node prueba-mesa/pc.ts <anfitriona|invitada> <carpeta de datos>
// Todo lo que dice y guarda es inventado. Escribe en la salida una línea JSON por cada cosa que pasa.
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { Endpoint, EndpointAddr, EndpointId, SecretKey } from '@number0/iroh';
import { Line, type LinePath } from '../src/server/line.ts';
import { startServer } from '../src/server/server.ts';

const [role, dataDir] = process.argv.slice(2) as ['anfitriona' | 'invitada', string];
const SEED = process.env.SEMILLA ?? 'en esta PC';
const EVERY_MS = Number(process.env.CADA ?? 4000);
const PULSE_MS = 20_000;
const started = Date.now();

const key = (name: string) => new Uint8Array(createHash('sha256').update(`prueba-mesa:${SEED}:${name}`).digest());
const say = (what: string, more: object = {}) => console.log(JSON.stringify({ at: Date.now(), role, what, ...more }));
const CODE_ALPN = new Uint8Array(Buffer.from('salas/prueba-mesa/codigo'));

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, 'close');
  return port;
}

mkdirSync(dataDir, { recursive: true });
const line = new Line({ secretKey: key(role), hidden: process.env.SIN_MOSTRAR_IP === '1' });
const port = await freePort();
const server = await startServer({ dataDir, port, line, offeredLanguages: ['es'] });
const origin = `http://127.0.0.1:${port}`;
const person = async (method: string, path: string, body?: object): Promise<Record<string, any>> => {
  const response = await fetch(`${origin}/api/${path}`, { method, headers: { Origin: origin, ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
  return { http: response.status, ...((await response.json()) as object) };
};
const endpoint = await line.endpoint();
say('abrió', { ms: Date.now() - started });
void endpoint.online().then(async () => {
  say('en línea', { ms: Date.now() - started, relay: endpoint.homeRelayStatus()[0]?.url });
  await sleep(5000);
  say('direcciones que anuncia', { propias: endpoint.addr().directAddresses().filter((at) => /^(127\.|\[::1\])/.test(at)).length, de_red: endpoint.addr().directAddresses().filter((at) => !/^(127\.|\[::1\])/.test(at)).length });
});

const notes = join(dataDir, 'prueba.json');
const saved: { room?: string; said: number } = existsSync(notes) ? JSON.parse(readFileSync(notes, 'utf8')) : { said: 0 };
const save = () => writeFileSync(notes, JSON.stringify(saved));

async function serveCode(code: string): Promise<void> {
  const counter = await Endpoint.bind({ secretKey: key('codigo'), alpns: [CODE_ALPN] });
  for (let incoming = await counter.acceptNext(); incoming; incoming = await counter.acceptNext()) {
    void (async () => {
      const connection = await (await incoming.accept()).connect();
      const { send } = await connection.acceptBi();
      await send.writeAll(new Uint8Array(Buffer.from(code)));
      await send.finish();
      await connection.closed();
    })().catch(() => {});
  }
}

async function askCode(): Promise<string> {
  const counter = await Endpoint.bind({ secretKey: SecretKey.generate().toBytes() });
  const address = new EndpointAddr(SecretKey.fromBytes(key('codigo')).public());
  for (let tries = 1; ; tries++) {
    try {
      const connection = await counter.connect(address, CODE_ALPN);
      const { send, recv } = await connection.openBi();
      await send.writeAll(new Uint8Array([1]));
      const code = Buffer.from(await recv.readToEnd(4096)).toString();
      connection.close(0n, new Uint8Array());
      await counter.close();
      say('recibió el código', { intentos: tries });
      return code;
    } catch {
      await sleep(3000);
    }
  }
}

if (role === 'anfitriona') {
  if (!saved.room) {
    saved.room = (await person('POST', 'rooms', { name: 'Feria de marzo' })).id;
    await person('POST', `rooms/${saved.room}/metasala`);
    save();
    let invited = await person('POST', `rooms/${saved.room}/metasala/invitations`, { name: 'Salón' });
    while (invited.http !== 201 && invited.http !== 200) {
      await sleep(200);
      invited = await person('POST', `rooms/${saved.room}/metasala/invitations`, { name: 'Salón' });
    }
    writeFileSync(join(dataDir, 'codigo.txt'), invited.code);
    say('mesa creada', { direccion: JSON.parse(Buffer.from(invited.code.slice(5), 'base64url').toString()).u.slice(0, 15) });
  }
  void serveCode(readFileSync(join(dataDir, 'codigo.txt'), 'utf8'));
} else if (!saved.room) {
  const code = await askCode();
  const room = (await person('POST', 'rooms', { name: 'Salón' })).id;
  for (;;) {
    const joining = Date.now();
    const joined = await person('POST', `rooms/${room}/metasala/join`, { code });
    say('entrar a la mesa', { http: joined.http, ms: Date.now() - joining, ...(joined.http >= 400 && { motivo: joined.message }) });
    if (joined.http < 300) break;
    await sleep(2000);
  }
  saved.room = room;
  save();
}
const room = saved.room!;

let silent = process.env.CALLADA === '1';
let stopping = false;
// Desde que se manda hasta que la mesa lo confirma: ida a la otra PC y vuelta, con lo que tarda Salas de los dos lados.
const sentAt = new Map<string, number>();
const roundTrips: number[] = [];
const talking = (async () => {
  while (!silent && !stopping) {
    const body = `${role} ${saved.said}`;
    sentAt.set(body, Date.now());
    const { http } = await person('POST', `rooms/${room}/raises`, { body, clientId: body.replace(' ', '-') }).catch(() => ({ http: 0 }));
    if (http === 200 || http === 201) {
      saved.said++;
      save();
    } else if (!stopping) say('no se pudo mandar', { http });
    await sleep(EVERY_MS);
  }
})();

function tableAddress(): string {
  const db = new DatabaseSync(join(dataDir, 'salas.db'), { readOnly: true });
  const { url } = db.prepare('SELECT url FROM metasala_links').get() as { url: string };
  db.close();
  return url;
}
const address = role === 'invitada' ? tableAddress() : null;

let before = '';
let pathBefore = '';
let pulse = Date.now();
const watching = (async () => {
  while (!stopping) {
    const { status } = await person('GET', `rooms/${room}/metasala`).catch(() => ({ status: null }) as Record<string, any>);
    if (status) {
      const connected = role === 'anfitriona' ? status.voices.some((voice: { connected?: boolean }) => voice.connected ?? true) : status.connected;
      const now = JSON.stringify({ conectada: connected, motivo: status.problem?.message ?? null });
      if (now !== before) say('estado', JSON.parse(now));
      before = now;
    }
    const paths: (LinePath | null)[] = address ? [await line.path(address)] : line.acceptedPaths();
    const camino = paths.map((path) => (path ? (path.direct ? 'directo' : 'intermedio') : 'ninguno')).join(' + ') || 'ninguno';
    const rtt = paths.map((path) => path?.rttMs ?? null);
    if (camino !== pathBefore) say('camino', { camino, rtt });
    pathBefore = camino;
    if (Date.now() - pulse >= PULSE_MS) {
      pulse = Date.now();
      say('pulso', { camino, rtt, ida_y_vuelta: middle(roundTrips.splice(0)) });
    }
    await sleep(250);
  }
})();

const unsubscribe = server.rooms.subscribe((notice) => {
  if (notice.type !== 'event' || notice.event.roomId !== room || !notice.event.metasala) return;
  const { body, metasala } = notice.event;
  if (!metasala.own) return say('llegó', { body });
  const sent = sentAt.get(body ?? '');
  if (sent !== undefined) roundTrips.push(Date.now() - sent);
});

function middle(values: number[]): string {
  return values.length === 0 ? 'nada confirmado' : `${values.sort((a, b) => a - b)[Math.floor(values.length / 2)]} ms`;
}

// Cada mensaje de la otra sala tiene que estar una sola vez y en orden.
function tally(): object {
  const arrived = server.rooms
    .eventsSince(room, 0)
    .filter(({ metasala, body }) => metasala && !metasala.own && !body?.endsWith(' fin'))
    .map(({ body }) => Number(/ (\d+)$/.exec(body ?? '')?.[1] ?? -1));
  const unique = new Set(arrived);
  return { mandó: saved.said, llegaron: arrived.length, repetidos: arrived.length - unique.size, faltan: arrived.length === 0 ? 0 : Math.max(...arrived) + 1 - unique.size, enOrden: arrived.every((n, index) => index === 0 || n > arrived[index - 1]!) };
}

async function finish(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await Promise.all([talking, watching]);
  say('cuenta', tally());
  unsubscribe();
  const closing = Date.now();
  await server.close();
  say('cerró', { ms: Date.now() - closing });
  process.exit(0);
}

for await (const order of createInterface({ input: process.stdin })) {
  if (order === 'salir') await finish();
  if (order === 'cuenta') say('cuenta', tally());
  if (order === 'callar') silent = true;
  if (order === 'fin') {
    silent = true;
    await talking;
    await person('POST', `rooms/${room}/raises`, { body: `${role} fin`, clientId: `${role}-fin` });
  }
}
