import { dataDir } from '../server/paths.ts';
import { PORT } from '../shared/network.ts';
import { openDesktop } from './desktop.ts';

openDesktop({ dataDir, port: PORT });
