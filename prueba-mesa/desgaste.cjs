// Prueba de desgaste: abre y cierra extremos, conexiones y flujos como lo haría la mesa, con cortes en medio de una espera.
// node desgaste.cjs <segundos>. Si el módulo tira abajo el programa, no llega a la última línea.
const { randomBytes } = require('node:crypto');
const { Endpoint, EndpointAddr, RelayMode } = require('@number0/iroh');

const SECONDS = Number(process.argv[2] ?? 50);
const ALPN = new Uint8Array(Buffer.from('salas/desgaste/0'));
const nothing = new Uint8Array();
const counts = { extremos: 0, conexiones: 0, respuestas: 0, cortadas: 0, rechazos: 0 };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const quiet = () => {};

// Solo en esta PC, sin servidores intermedios: miles de conexiones de prueba no tienen por qué pasar por los de ellos.
const bind = () => {
  const builder = Endpoint.builder();
  builder.applyMinimal();
  builder.relayMode(RelayMode.disabled());
  builder.alpns([ALPN]);
  builder.bindAddr('127.0.0.1:0');
  counts.extremos++;
  return builder.bind();
};

async function serve(host) {
  for (let incoming = await host.acceptNext(); incoming; incoming = await host.acceptNext()) {
    void (async () => {
      const connection = await (await incoming.accept()).connect();
      for (;;) {
        const { send, recv } = await connection.acceptBi();
        void (async () => {
          const asked = await recv.read(65_536);
          // La mitad son esperas que nadie contesta, como un wait de 50 segundos: la otra punta las corta.
          if (asked[0] === 0) await recv.read(1);
          await send.writeAll(new Uint8Array(randomBytes(20_000)));
          await send.finish();
        })().catch(() => send.reset(0n).catch(quiet));
      }
    })().catch(quiet);
  }
}

async function round() {
  const host = await bind();
  const guest = await bind();
  void serve(host);
  const watching = host.watchAddr(quiet);
  for (let times = 0; times < 4; times++) {
    const connection = await guest.connect(new EndpointAddr(host.id(), null, host.boundSockets().filter((at) => at.startsWith('127.'))), ALPN);
    counts.conexiones++;
    const paths = connection.watchPaths(quiet);
    const calls = Array.from({ length: 12 }, async (_, index) => {
      const { send, recv } = await connection.openBi();
      if (index % 2) {
        await send.writeAll(new Uint8Array([1]));
        for (let chunk = await recv.read(65_536); chunk.length > 0; chunk = await recv.read(65_536));
        counts.respuestas++;
      } else {
        await send.writeAll(new Uint8Array([0]));
        const waiting = recv.read(1).catch(quiet);
        await pause(Math.random() * 20);
        await send.reset(0n).catch(quiet);
        await waiting;
        counts.cortadas++;
      }
    });
    await Promise.all(calls.map((call) => call.catch(() => counts.rechazos++)));
    if (times % 2) connection.close(0n, nothing);
    await paths.stop();
  }
  // Cerrar con pedidos en curso, como cuando se cierra Salas con la mesa abierta.
  const last = await guest.connect(new EndpointAddr(host.id(), null, host.boundSockets().filter((at) => at.startsWith('127.'))), ALPN);
  const hanging = Array.from({ length: 4 }, async () => {
    const { send, recv } = await last.openBi();
    await send.writeAll(new Uint8Array([0]));
    await recv.read(1);
  });
  for (const call of hanging) call.catch(quiet);
  await pause(5);
  await Promise.all([host.close(), guest.close()]);
  await watching.stop();
}

(async () => {
  const until = Date.now() + SECONDS * 1000;
  let rounds = 0;
  while (Date.now() < until) {
    await Promise.all([round(), round(), round()]);
    rounds += 3;
  }
  console.log(JSON.stringify({ vueltas: rounds, ...counts, memoria: `${Math.round(process.memoryUsage().rss / 1024 / 1024)} MB` }));
  const finishing = Date.now();
  process.once('exit', (code) => console.log(`terminó solo, con ${code}, a los ${Date.now() - finishing} ms`));
  if (process.versions.electron) setTimeout(() => require('electron').app.exit(0), 1000);
})().catch((error) => {
  console.log('FALLÓ', error);
  process.exit(1);
});
