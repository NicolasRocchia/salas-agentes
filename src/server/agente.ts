import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { HOST, PORT } from '../shared/network.ts';
import { Agents } from './agents.ts';
import { openDatabase } from './db.ts';
import { RequestError } from './errors.ts';
import { dataDir } from './paths.ts';

const USAGE = `Uso:
  npm run agente -- Claude                  crea el agente
  npm run agente -- Claude --nuevo-token    reemplaza su token`;

function readArguments() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { 'nuevo-token': { type: 'boolean', default: false } },
    });
    return positionals.length === 1 ? { name: positionals[0]!, renew: values['nuevo-token'] } : null;
  } catch {
    return null;
  }
}

const options = readArguments();
if (!options) {
  console.error(USAGE);
  process.exit(1);
}

mkdirSync(dataDir, { recursive: true });
const db = openDatabase(join(dataDir, 'salas.db'));
try {
  const agents = new Agents(db);
  const { name, token } = options.renew ? agents.renewToken(options.name) : agents.create(options.name);
  console.log(`${options.renew ? 'Token nuevo para' : 'Agente creado:'} ${name}

Conectalo desde la carpeta donde abrís Claude Code:
${options.renew ? '\n  claude mcp remove salas' : ''}
  claude mcp add --transport http salas http://${HOST}:${PORT}/mcp --header "Authorization: Bearer ${token}"

El token no se vuelve a mostrar. Usá un agente distinto por cada sesión.`);
} catch (error) {
  if (!(error instanceof RequestError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
