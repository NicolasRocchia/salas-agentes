// ¿Llega todo lo que quedó esperando, entre dos redes? node prueba-mesa/cola-internet.ts <anfitriona|invitada> <carpeta de datos>
import { setTimeout as sleep } from 'node:timers/promises';
import { arrived, connected, Pc, type Role, type Said } from './proceso.ts';

const [role, dataDir] = process.argv.slice(2) as [Role, string];
const LONG_MS = 9 * 60_000;
const pc = new Pc(role, role === 'invitada' ? { CADA: '1000' } : {}, dataDir);
const say = (...words: string[]) => console.log(`${new Date().toISOString().slice(11, 21)}  ${words.join(' ')}`);
const heard = (body: string) => (said: Said) => said.what === 'llegó' && said.body === body;

async function wait(since: number, wanted: (said: Said) => boolean, what: string): Promise<void> {
  if (!(await pc.until(since, wanted, LONG_MS))) throw new Error(`No pasó: ${what}.`);
}

// Por orden de llegada y no por hora: el reloj de dos procesos puede diferir en milisegundos.
const since = (told: number, what: string) => (said: Said) => said.what === what && pc.log.indexOf(said) >= told;

async function count(): Promise<string> {
  const told = pc.log.length;
  pc.order('cuenta');
  const said = await pc.until(0, since(told, 'cuenta'), 10_000);
  if (!said) throw new Error('No contestó la cuenta.');
  return JSON.stringify({ mandó: said['mandó'], llegaron: said['llegaron'], repetidos: said['repetidos'], faltan: said['faltan'], enOrden: said['enOrden'] });
}

async function leave(): Promise<void> {
  const told = pc.log.length;
  pc.order('salir');
  await wait(0, since(told, 'cerró'), 'cerrar');
}

if (role === 'anfitriona') {
  pc.open();
  await wait(0, arrived, 'que llegue la otra sala');
  let over = false;
  const ending = wait(0, heard('invitada fin'), 'que la otra sala termine').finally(() => (over = true));
  while (!over) {
    say('hasta ahora', await count());
    await Promise.race([ending, sleep(10_000)]);
  }
  await ending;
  pc.order('fin');
  await sleep(20_000);
  say('AL FINAL', await count());
  await leave();
} else {
  pc.open();
  await wait(0, connected, 'entrar a la mesa');
  await wait(0, ({ what, motivo }) => what === 'estado' && /muchos mensajes/.test(motivo ?? ''), 'llegar al límite');
  await sleep(8000);
  pc.order('callar');
  await sleep(1500);
  say('llegó a su límite y cierra Salas', await count());
  await leave();
  await sleep(65_000);
  pc.env['CALLADA'] = '1';
  const up = pc.open();
  say('vuelve a abrir, sin escribir nada más');
  await wait(up, connected, 'volver a la mesa');
  pc.order('fin');
  await wait(up, heard('anfitriona fin'), 'que la otra sala conteste');
  say('AL FINAL', await count());
  await leave();
}
process.exit(0);
