import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { HOST, PORT } from '../shared/network.ts';
import { texts } from '../shared/texts/index.ts';
import { Agents } from './agents.ts';
import { openDatabase } from './db.ts';
import { RequestError } from './errors.ts';
import { adoptLanguage, adoptSavedLanguage, languageFromEnvironment, LanguageNotChosen } from './installation.ts';
import { dataDir } from './paths.ts';

function readArguments() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { 'nuevo-token': { type: 'boolean', default: false }, remoto: { type: 'boolean', default: false }, invitado: { type: 'string' }, convoca: { type: 'boolean', default: false } },
    });
    if (positionals.length !== 1 || (values.invitado !== undefined && values['nuevo-token']) || (values.convoca && values.invitado === undefined)) return null;
    const guestOf = values.invitado;
    return { name: positionals[0]!, renew: values['nuevo-token'], remote: values.remoto || guestOf !== undefined, guestOf, convenes: values.convoca };
  } catch {
    return null;
  }
}

const path = join(dataDir, 'salas.db');
// Cómo se usa el comando, o por qué no abre la base, lo dice en el idioma de la instalación.
adoptSavedLanguage(path);
const options = readArguments();
if (!options) {
  console.error(texts().terminal.agent.usage);
  process.exit(1);
}

mkdirSync(dataDir, { recursive: true });
const db = openDatabase(path);
try {
  await adoptLanguage(db, languageFromEnvironment);
  const say = texts().terminal.agent;
  const agents = new Agents(db);
  const { name, token } = options.renew
    ? agents.renewToken(options.name, options.remote)
    : options.guestOf !== undefined
      ? agents.createGuest(options.name, options.guestOf, options.convenes)
      : agents.create(options.name, options.remote);
  const done = options.renew ? say.renewed : options.guestOf !== undefined ? say.guestCreated : say.created;
  const steps = options.remote
    ? [say.remoteSteps, '', `  ${token}`, '', say.remoteHeader]
    : [
        say.localSteps,
        '',
        ...(options.renew ? ['  claude mcp remove salas'] : []),
        `  claude mcp add --transport http salas http://${HOST}:${PORT}/mcp --header "Authorization: Bearer ${token}"`,
      ];
  console.log([done({ name }), '', ...steps, '', say.once].join('\n'));
} catch (error) {
  if (!(error instanceof RequestError || error instanceof LanguageNotChosen)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
