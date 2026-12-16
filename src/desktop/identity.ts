import { join } from 'node:path';

export const APP_NAME = 'Salas';
// Windows asocia por este id los avisos y la barra de tareas con el acceso directo: tiene que ser el mismo.
export const APP_ID = 'local.salas-agentes';
export const ICON_PATH = join(import.meta.dirname, 'icono.ico');
