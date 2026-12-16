import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEV_WEB_PORT, HOST, PORT } from '../shared/network.ts';
import { Agents } from './agents.ts';
import { createApp } from './app.ts';
import { openDatabase } from './db.ts';
import { dataDir, databasePath, projectRoot } from './paths.ts';
import { Rooms } from './rooms.ts';

const isDev = process.argv.includes('--dev');
const ports = isDev ? [PORT, DEV_WEB_PORT] : [PORT];

mkdirSync(dataDir, { recursive: true });
const db = openDatabase(databasePath);
const app = await createApp({
  agents: new Agents(db),
  rooms: new Rooms(db, join(dataDir, 'salas')),
  allowedHosts: ports.flatMap((port) => [`${HOST}:${port}`, `localhost:${port}`]),
  webDir: join(projectRoot, 'dist/web'),
});

async function shutDown(): Promise<void> {
  await app.close();
  db.close();
  process.exit(0);
}
process.once('SIGINT', shutDown);
process.once('SIGTERM', shutDown);

try {
  await app.listen({ host: HOST, port: PORT });
  console.log(`Salas en http://${HOST}:${isDev ? DEV_WEB_PORT : PORT}`);
} catch (error) {
  db.close();
  const inUse = (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
  console.error(inUse ? `El puerto ${PORT} ya está en uso. ¿La app ya está abierta?` : error);
  process.exit(1);
}
