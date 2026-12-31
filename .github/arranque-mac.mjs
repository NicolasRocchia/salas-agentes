import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = Number(process.argv[2] ?? 4310);
const windows = process.platform === 'win32';
const site = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;

function check(what, seen, wanted) {
  const good = wanted instanceof RegExp ? wanted.test(String(seen)) : JSON.stringify(seen) === JSON.stringify(wanted);
  if (!good) failures++;
  console.log(`${good ? 'bien ' : 'FALLA'} ${what}: ${JSON.stringify(seen)}${good ? '' : ` — esperaba ${wanted}`}`);
}

async function until(what, look, ms = 60_000) {
  const limit = Date.now() + ms;
  for (;;) {
    const found = await look().catch(() => null);
    if (found) return found;
    if (Date.now() > limit) throw new Error(`No llegó: ${what}`);
    await sleep(150);
  }
}

async function start(env) {
  const child = windows
    ? spawn(process.execPath, ['src/server/main.ts'], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn('npm', ['start'], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const ended = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })));
  await until('la dirección en la terminal', async () => {
    if (child.exitCode !== null) throw new Error(output);
    return output.includes(site);
  }).catch((error) => {
    console.log(output);
    throw error;
  });
  return { child, output: () => output, ended };
}

async function ctrlC({ child, ended }) {
  if (windows) child.kill('SIGINT');
  else process.kill(-child.pid, 'SIGINT');
  const result = await Promise.race([ended, sleep(15_000).then(() => 'sigue abierta')]);
  const free = await fetch(site).then(() => false, () => true);
  return { result, free };
}

async function api(method, path, body) {
  const response = await fetch(`${site}/api${path}`, {
    method,
    headers: { origin: site, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

let who = {};
async function tool(name, args) {
  const response = await fetch(`${site}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { ...who, ...args } } }),
  });
  const text = await response.text();
  const line = text.split('\n').find((candidate) => candidate.startsWith('data: '));
  const { result } = JSON.parse(line ? line.slice(6) : text);
  if (result.isError) throw new Error(`${name}: ${result.content[0].text}`);
  return JSON.parse(result.content[0].text);
}

const project = mkdtempSync(join(tmpdir(), 'mi tienda ñandú '));
const git = (...args) => execFileSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: project, encoding: 'utf8' }).trim();
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'Ada');
git('config', 'user.email', 'ada@example.com');
git('config', 'core.autocrlf', 'false');
const composed = 'guía.md'.normalize('NFC');
writeFileSync(join(project, composed.normalize('NFD')), '# Guía\n\nEl envío se cobra aparte.\n');
git('add', '-A');
git('commit', '-q', '-m', 'inicio');

const first = await start({ SALAS_IDIOMA: 'es' });
console.log(first.output().trim().split('\n').slice(-3).join('\n'));
check('idioma elegido con SALAS_IDIOMA', (await api('GET', '/language')).language, 'es');
const page = await (await fetch(site)).text();
check('la página abre', page.match(/<title>(.*)<\/title>/)?.[1], 'Salas');
const script = page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
check('la interfaz está compilada', (await fetch(site + script)).status, 200);

const room = await api('POST', '/rooms', { name: 'Tienda' });
const joined = await tool('room_join', { room: room.id, name: 'Beto' });
who = { room: room.id, key: joined.key };
await api('POST', `/rooms/${room.id}/messages`, { body: '@Beto ¿qué mensaje ve quien compra?', clientId: randomUUID() });
const { events } = await tool('read', {});
check('el agente lee el mensaje', events.at(-1).body, '@Beto ¿qué mensaje ve quien compra?');
check('y contesta', typeof (await tool('send', { body: 'Que el envío se cobra aparte.', client_id: randomUUID() })).seq, 'number');
const doc = await tool('doc_patch', { section: 'Envío', content: 'Se cobra aparte.', reason: 'Lo acordado' });
check('escribe en el documento', doc.saved, true);

const linked = await api('PUT', `/rooms/${room.id}/repo`, { path: project });
check('la carpeta del proyecto', existsSync(linked.repo), true);
const beto = linked.participants.find((participant) => participant.name === 'Beto');
await api('PUT', `/rooms/${room.id}/repo/editor`, { agentId: beto.id });
const listed = JSON.stringify(await tool('repo_list', {}));
const shown = [composed, composed.normalize('NFD')].find((name) => listed.includes(name));
check('ve el archivo con acento', shown?.normalize('NFC'), composed);
console.log('nombre compuesto:', shown === composed);
const file = await tool('repo_read', { path: shown });
await tool('repo_edit', { path: shown, revision: file.revision, old_text: 'aparte', new_text: 'con el pedido', reason: 'Lo acordado' });
await tool('repo_create', { path: 'textos/año nuevo.md', content: 'Feliz año.\n', reason: 'Prueba' });

const changes = () => api('GET', `/rooms/${room.id}/changes`);
const lastRun = async () => (await api('GET', '/rooms')).find(({ id }) => id === room.id).run;
const accept = async (command) => {
  await tool('repo_run', { command, reason: 'Prueba' });
  const asked = await lastRun();
  await api('POST', `/rooms/${room.id}/runs/${asked.id}/approve`, { token: (await changes()).token });
};
await accept(`node -p "process.platform" && node -p "require('fs').readdirSync('.').join()"`);
const run = await until('el final del comando', async () => {
  const last = await lastRun();
  return last && !['pending', 'running'].includes(last.state) && last;
});
check('un comando corre en la copia', run.state, 'passed');
const { output } = await api('GET', `/rooms/${room.id}/runs/${run.id}/output`);
check('y muestra su salida', output, new RegExp(process.platform));
console.log(output.trim());

await accept('node -e "setTimeout(() => {}, 98765)"');
const long = await until('el comando largo', async () => {
  const last = await lastRun();
  return last?.state === 'running' && last;
});
await sleep(1_000);
await api('POST', `/rooms/${room.id}/runs/${long.id}/cut`);
const cut = await until('el corte', async () => {
  const last = await lastRun();
  return last?.state !== 'running' && last;
});
check('cortar un comando', cut.state, 'cut');
if (!windows) {
  await sleep(500);
  const left = execFileSync('sh', ['-c', 'ps -A -o pid=,command= | grep "98765" | grep -v grep || true'], { encoding: 'utf8' }).trim();
  check('no queda nada corriendo', left, '');
}

const pending = await changes();
check('cambios para revisar', pending.files.map(({ path }) => path.normalize('NFC')).sort(), [composed, 'textos/año nuevo.md']);
await api('POST', `/rooms/${room.id}/changes/commit`, { token: pending.token, message: 'textos del envío', head: pending.head });
check('aplica en el proyecto', readFileSync(join(project, shown), 'utf8'), /con el pedido/);
check('y hace el commit', git('log', '-1', '--format=%s'), 'textos del envío');
check('el proyecto queda limpio', git('status', '--short'), '');
check('con los archivos de siempre', git('ls-files').split('\n').length, 2);

const closed = await ctrlC(first);
check('Ctrl+C cierra Salas y suelta el puerto', closed.free, true);
console.log('salida de npm start:', JSON.stringify(closed.result));

const second = await start({ SALAS_IDIOMA: '' });
check('al volver a abrir sigue en español', JSON.stringify(await api('GET', '/language')), /es/);
const again = (await api('GET', '/rooms')).find(({ id }) => id === room.id);
check('y la sala sigue ahí', again?.name, 'Tienda');
check('Beto entra con la misma clave', (await tool('read', { since: 0 })).events.length, /^[1-9]/);
await ctrlC(second);

console.log(failures ? `${failures} fallas` : 'todo bien');
process.exitCode = failures ? 1 : 0;
