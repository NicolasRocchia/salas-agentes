import { DEV_WEB_PORT, HOST, PORT, REMOTE_PORT } from '../shared/network.ts';
import { languageFromEnvironment, LanguageNotChosen } from './installation.ts';
import { dataDir } from './paths.ts';
import { isPortInUse, startServer } from './server.ts';

const isDev = process.argv.includes('--dev');

try {
  const server = await startServer({ dataDir, port: PORT, remotePort: REMOTE_PORT, extraPorts: isDev ? [DEV_WEB_PORT] : [], chooseLanguage: languageFromEnvironment });
  const shutDown = async () => {
    await server.close();
    process.exit(0);
  };
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
  console.log(`Salas en http://${HOST}:${isDev ? DEV_WEB_PORT : PORT}`);
} catch (error) {
  console.error(isPortInUse(error) ? `El puerto ${PORT} ya está en uso. ¿La app ya está abierta?` : error instanceof LanguageNotChosen ? error.message : error);
  process.exit(1);
}
