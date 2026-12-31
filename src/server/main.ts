import { join } from 'node:path';
import { DEV_WEB_PORT, HOST, PORT, REMOTE_PORT } from '../shared/network.ts';
import { texts } from '../shared/texts/index.ts';
import { adoptSavedLanguage, languageFromEnvironment, LanguageNotChosen } from './installation.ts';
import { dataDir } from './paths.ts';
import { isPortInUse, startServer } from './server.ts';

const isDev = process.argv.includes('--dev');

// Si Salas no llega a abrir, lo dice en el idioma de la instalación.
adoptSavedLanguage(join(dataDir, 'salas.db'));
try {
  const server = await startServer({ dataDir, port: PORT, remotePort: REMOTE_PORT, extraPorts: isDev ? [DEV_WEB_PORT] : [], chooseLanguage: languageFromEnvironment });
  const shutDown = async () => {
    await server.close();
    process.exit(0);
  };
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
  console.log(texts().terminal.serving({ url: `http://${HOST}:${isDev ? DEV_WEB_PORT : PORT}` }));
} catch (error) {
  console.error(isPortInUse(error) ? texts().terminal.portInUse({ port: PORT }) : error instanceof LanguageNotChosen ? error.message : error);
  process.exit(1);
}
