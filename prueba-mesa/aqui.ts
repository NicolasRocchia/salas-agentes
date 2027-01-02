// Las dos PC en esta misma máquina, con cortes: node prueba-mesa/aqui.ts [escenarios]
import { setTimeout as sleep } from 'node:timers/promises';
import { connected, cut, Pc, took } from './proceso.ts';

const QUIET_MS = 6000;

type Play = (host: Pc, guest: Pc, note: (what: string, value: string) => void) => Promise<void>;

const restart = (who: 'host' | 'guest', hard: boolean, offMs = 2000): Play => async (host, guest, note) => {
  const [moved, other] = who === 'host' ? [host, guest] : [guest, host];
  const asked = Date.now();
  let down = asked;
  if (hard) moved.kill();
  else {
    moved.order('salir');
    down = (await moved.until(asked, ({ what }) => what === 'cuenta'))!.at;
    await moved.until(asked, ({ what }) => what === 'cerró');
  }
  await sleep(offMs);
  const up = moved.open();
  const opened = await moved.until(up, ({ what }) => what === 'abrió');
  const arrived = await other.until(opened!.at, ({ what, body }) => what === 'llegó' && Boolean(body));
  note('la invitada notó el corte', took(down, await guest.until(down, cut, 1)));
  note('vuelve a estar conectada, desde que se abrió Salas', took(up, await guest.until(up, connected)));
  note('primer mensaje que llega, desde que se abrió Salas', took(up, arrived));
};

const restartOften: Play = async (host, guest, note) => {
  let up = 0;
  for (let times = 0; times < 4; times++) {
    guest.kill();
    up = guest.open();
    await guest.until(up, connected, 20_000);
    await sleep(500);
  }
  note('vuelve a estar conectada, desde la cuarta vez que se abrió', took(up, await guest.until(up, connected)));
  note('primer mensaje que llega, desde la cuarta vez que se abrió', took(up, await host.until(up, ({ what }) => what === 'llegó')));
};

const SCENARIOS: Record<string, Play> = {
  'anfitriona cierra y abre': restart('host', false),
  'anfitriona se corta de golpe': restart('host', true),
  'invitada cierra y abre': restart('guest', false),
  'invitada se corta de golpe': restart('guest', true),
  'anfitriona apagada 70 segundos': restart('host', true, 70_000),
  'invitada se corta cuatro veces seguidas': restartOften,
};

async function run(name: string, play: Play, seed: string): Promise<string[]> {
  const notes: string[] = [];
  const note = (what: string, value: string) => void notes.push(`  ${what}: ${value}`);
  const shared = { SEMILLA: seed };
  const host = new Pc('anfitriona', shared);
  const guest = new Pc('invitada', shared);
  host.open();
  await host.until(0, ({ what }) => what === 'mesa creada');
  guest.open();
  const joined = await guest.until(0, ({ what, http }) => what === 'entrar a la mesa' && http < 300);
  note('entrar a la mesa con el código', joined ? `${joined.ms} ms` : 'no pasó');
  await guest.until(0, connected);
  await Promise.all([guest.until(0, ({ what }) => what === 'llegó'), host.until(0, ({ what }) => what === 'llegó')]);
  await sleep(QUIET_MS);
  note('camino', guest.log.filter(({ what }) => what === 'camino').map(({ camino, rtt }) => `${camino} (${rtt.join()} ms)`).join(' → '));
  await play(host, guest, note);
  await sleep(QUIET_MS);
  const asked = Date.now();
  for (const pc of [host, guest]) pc.order('callar');
  await sleep(QUIET_MS);
  for (const pc of [host, guest]) pc.order('cuenta');
  const [ours, theirs] = await Promise.all([host, guest].map((pc) => pc.until(asked, ({ what }) => what === 'cuenta', 5000)));
  note('anfitriona', JSON.stringify(ours && { mandó: ours['mandó'], llegaron: ours['llegaron'], repetidos: ours['repetidos'], enOrden: ours['enOrden'] }));
  note('invitada', JSON.stringify(theirs && { mandó: theirs['mandó'], llegaron: theirs['llegaron'], repetidos: theirs['repetidos'], enOrden: theirs['enOrden'] }));
  note('no se perdió nada', String(ours?.['mandó'] === theirs?.['llegaron'] && theirs?.['mandó'] === ours?.['llegaron']));
  host.kill();
  guest.kill();
  return [`== ${name}`, ...notes];
}

const wanted = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(SCENARIOS);
const stamp = Date.now();
const results = await Promise.all(wanted.map((name, index) => run(name, SCENARIOS[name]!, `${stamp}-${index}`)));
console.log(results.flat().join('\n'));
process.exit(0);
