import { dataDir } from '../server/paths.ts';
import { PORT, REMOTE_PORT } from '../shared/network.ts';
import { openDesktop } from './desktop.ts';

// Electron abre los .asar como si fueran carpetas, y eso impide copiar el node_modules de un repo.
process.noAsar = true;
openDesktop({ dataDir, port: PORT, remotePort: REMOTE_PORT });
