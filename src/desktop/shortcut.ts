import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app, shell } from 'electron';
import { projectRoot } from '../server/paths.ts';
import { APP_ID, APP_NAME, ICON_PATH } from './identity.ts';

const startMenu = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
const created = [app.getPath('desktop'), startMenu].map((folder) => {
  const path = join(folder, `${APP_NAME} (proyecto).lnk`);
  mkdirSync(dirname(path), { recursive: true });
  const ok = shell.writeShortcutLink(path, {
    target: process.execPath,
    args: `"${projectRoot}"`,
    cwd: projectRoot,
    description: 'Salas de agentes',
    icon: ICON_PATH,
    iconIndex: 0,
    appUserModelId: APP_ID,
  });
  console.log(ok ? `Creado: ${path}` : `No se pudo crear: ${path}`);
  return ok;
});

app.exit(created.every(Boolean) ? 0 : 1);
