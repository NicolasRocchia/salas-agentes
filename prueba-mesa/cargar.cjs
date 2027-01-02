// Que el módulo cargue, que la clave fija dé siempre la misma identidad y que dos extremos se hablen. Sirve para Node y para Electron.
const { createHash } = require('node:crypto');
const { Endpoint, EndpointAddr, EndpointId, SecretKey } = require('@number0/iroh');

const text = (value) => new Uint8Array(Buffer.from(value));
const ALPN = text('salas/prueba/0');
const key = (seed) => new Uint8Array(createHash('sha256').update(`prueba de la mesa: ${seed}`).digest());

async function main() {
  const started = Date.now();
  const at = () => `${Date.now() - started} ms`;
  console.log('programa', process.versions.electron ? `Electron ${process.versions.electron}` : `Node ${process.versions.node}`, process.platform, process.arch);
  const host = await Endpoint.bind({ alpns: [ALPN], secretKey: key('anfitriona') });
  const guest = await Endpoint.bind({ alpns: [ALPN], secretKey: key('invitada') });
  console.log('identidad fija', host.id().toString() === SecretKey.fromBytes(key('anfitriona')).public().toString(), host.id().fmtShort(), at());
  await Promise.all([host.online(), guest.online()]);
  console.log('en línea', at(), host.homeRelayStatus().map(({ url, isConnected }) => [url, isConnected]));

  void (async () => {
    for (let incoming = await host.acceptNext(); incoming; incoming = await host.acceptNext()) {
      const connection = await (await incoming.accept()).connect();
      void (async () => {
        for (;;) {
          const { send, recv } = await connection.acceptBi();
          const said = Buffer.from(await recv.readToEnd(10_000)).toString();
          await send.writeAll(text(`eco de ${said}`));
          await send.finish();
        }
      })().catch(() => {});
    }
  })();

  const dialing = Date.now();
  const connection = await guest.connect(new EndpointAddr(EndpointId.fromString(host.id().toString())), ALPN);
  const { send, recv } = await connection.openBi();
  await send.writeAll(text('hola'));
  await send.finish();
  console.log('respuesta', Buffer.from(await recv.readToEnd(10_000)).toString(), `${Date.now() - dialing} ms desde solo el identificador`);
  await new Promise((done) => setTimeout(done, 1500));
  console.log('caminos', connection.paths().map(({ isSelected, isIp, isRelay, rttMs }) => ({ isSelected, isIp, isRelay, rttMs })));
  connection.close(0n, text('listo'));
  await Promise.all([guest.close(), host.close()]);
  console.log('cerrado', at());
}

const finish = (code) => {
  if (process.versions.electron) require('electron').app.exit(code);
  else process.exitCode = code;
};
const run = () => main().then(() => finish(0), (error) => { console.log('FALLÓ', error); finish(1); });
setTimeout(() => { console.log('tope de tiempo'); process.exit(2); }, 45_000).unref();
if (process.versions.electron) require('electron').app.whenReady().then(run);
else void run();
