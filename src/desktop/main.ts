import { join } from 'node:path';
import { app } from 'electron';
import { dataDir } from '../server/paths.ts';
import { PORT, REMOTE_PORT } from '../shared/network.ts';
import { openDesktop } from './desktop.ts';
import { APP_NAME } from './identity.ts';

// Electron abre los .asar como si fueran carpetas, y eso impide copiar el node_modules de un repo.
process.noAsar = true;
// Instalada, la carpeta del programa se reemplaza en cada actualización.
const dir = app.isPackaged ? join(app.getPath('appData'), APP_NAME) : dataDir;
openDesktop({ dataDir: dir, port: PORT, remotePort: REMOTE_PORT });
