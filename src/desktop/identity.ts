import { join } from 'node:path';
import { app } from 'electron';

export const APP_NAME = 'Salas';
// Windows asocia por este id los avisos y la barra de tareas con el acceso directo: tiene que ser el mismo.
// La versión del repo usa otro: si lo comparten, Windows puede mandarle a una el clic en un aviso de la otra.
export const APP_ID = app.isPackaged ? 'local.salas-agentes' : 'local.salas-agentes-proyecto';
export const ICON_PATH = join(import.meta.dirname, 'icono.ico');
