import { join, resolve } from 'node:path';

export const projectRoot = resolve(import.meta.dirname, '../..');
export const dataDir = join(projectRoot, 'salas-data');
export const databasePath = join(dataDir, 'salas.db');
