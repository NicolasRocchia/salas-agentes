import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { connect, createServer } from 'node:net';
import { test, type TestContext } from 'node:test';
import { freePort, PORTS, RESERVE } from './helpers.ts';

const REPEATS = 20;
const HELPERS = new URL('./helpers.ts', import.meta.url).href;

// Puertos que el resto de la suite no sortea ni reserva: lo que se pide de acá no compite con los demás archivos.
let spare = PORTS[1] + RESERVE;
const apart = () => spare++;

// El azar ofrece primero estos puertos y después sigue solo.
function offer(t: TestContext, ports: number[]) {
  const random = crypto.randomInt;
  const pick = t.mock.method(crypto, 'randomInt', ((min: number, max: number) => ports[pick.mock.callCount()] ?? random(min, max)) as typeof random);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return pick;
}

// Otro proceso que pide puertos con el mismo freePort y sigue vivo mientras tenga abierta la entrada. A él también el azar le ofrece primero los de offered.
function drawer(t: TestContext, count: number, offered: number[]) {
  const script = `
    import crypto from 'node:crypto';
    import { syncBuiltinESMExports } from 'node:module';
    const random = crypto.randomInt;
    const offered = ${JSON.stringify(offered)};
    crypto.randomInt = (...range) => offered.shift() ?? random(...range);
    syncBuiltinESMExports();
    const { freePort } = await import(${JSON.stringify(HELPERS)});
    const ports = [];
    for (let left = ${count}; left > 0; left--) ports.push(await freePort());
    console.log(JSON.stringify(ports));
    process.stdin.resume();
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  const ports = new Promise<number[]>((resolve, reject) => {
    let written = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      written += chunk;
      if (written.includes('\n')) resolve(JSON.parse(written));
    });
    child.on('exit', (code) => reject(new Error(`El otro proceso terminó sin entregar sus puertos (${code}).`)));
  });
  return { child, ports };
}

test('freePort no reparte dos veces un puerto en el mismo proceso, por más que el azar lo repita', async (t) => {
  const first = await freePort();
  const pick = offer(t, Array<number>(REPEATS).fill(first));
  assert.notEqual(await freePort(), first);
  assert.ok(pick.mock.callCount() > REPEATS, 'el puerto repetido se ofreció y se descartó cada vez');
});

test('freePort no entrega un puerto que pidió otro proceso que sigue vivo, aunque todavía no lo haya abierto', { timeout: 30_000 }, async (t) => {
  const [taken] = await drawer(t, 1, [apart()]).ports;
  offer(t, [taken!]);
  assert.notEqual(await freePort(), taken);
});

test('el puerto de un proceso que terminó vuelve a estar disponible', { timeout: 30_000 }, async (t) => {
  const { child, ports } = drawer(t, 1, [apart()]);
  const [left] = await ports;
  child.kill();
  await once(child, 'exit');
  offer(t, [left!]);
  assert.equal(await freePort(), left);
});

test('un puerto que resultó ocupado no queda reservado', async (t) => {
  const port = apart();
  const busy = createServer().listen(port, '127.0.0.1');
  t.after(() => busy.close());
  await once(busy, 'listening');
  offer(t, [port]);
  assert.notEqual(await freePort(), port);
  const reserve = createServer().listen(port + RESERVE, '127.0.0.1');
  t.after(() => reserve.close());
  await once(reserve, 'listening');
});

test('una conexión ajena a la reserva de un puerto se corta y no deja colgado al proceso', { timeout: 15_000 }, async (t) => {
  const { child, ports } = drawer(t, 1, [apart()]);
  const [port] = await ports;
  const stranger = connect(port! + RESERVE, '127.0.0.1').on('error', () => {});
  t.after(() => stranger.destroy());
  const cut = new Promise((resolve) => stranger.on('close', resolve));
  await once(stranger, 'connect');
  await cut;
  child.stdin.end();
  assert.deepEqual(await once(child, 'exit'), [0, null]);
});

test('varios procesos que piden puertos a la vez no reciben ninguno repetido, aunque el azar les ofrezca los mismos', { timeout: 60_000 }, async (t) => {
  const [processes, each] = [4, 15];
  const offered = Array.from({ length: processes * each }, apart);
  const drawers = Array.from({ length: processes }, () => drawer(t, each, offered));
  const ports = (await Promise.all(drawers.map((one) => one.ports))).flat();
  assert.equal(ports.length, offered.length);
  assert.ok(ports.filter((port) => offered.includes(port)).length > offered.length / 2, 'los procesos se disputaron los puertos ofrecidos');
  assert.equal(new Set(ports).size, ports.length);
});
