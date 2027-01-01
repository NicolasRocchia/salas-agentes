import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { openDatabase } from '../src/server/db.ts';
import {
  adoptLanguage,
  adoptSavedLanguage,
  languageFromEnvironment,
  LanguageNotChosen,
  offeredLanguages,
  settleLanguage,
  type ChooseLanguage,
} from '../src/server/installation.ts';
import { startServer } from '../src/server/server.ts';
import { currentLanguage, OFFERED, setLanguage, type InstallLanguage } from '../src/shared/texts/index.ts';
import { freePort, onEnd, openRooms, startApp, tempDir } from './helpers.ts';

const BOTH: readonly InstallLanguage[] = ['es', 'en'];
const NOT_CHOSEN =
  'Falta elegir el idioma. Para usar Salas en español, arrancá con SALAS_IDIOMA=es. Se elige una sola vez.\n' +
  'No language chosen yet. To use Salas in English, start with SALAS_IDIOMA=en. You choose only once.';
const UNKNOWN =
  'Salas está configurada en un idioma que esta versión no trae. Instalá una versión más nueva.\n' +
  "Salas is set to a language this version doesn't include. Install a newer version.";

const neverAsked: ChooseLanguage = () => assert.fail('No tenía que preguntar.');
const keptIn = (db: DatabaseSync) => db.prepare("SELECT value FROM settings WHERE name = 'language'").all().map(({ value }) => value);
const personIn = (db: DatabaseSync) => db.prepare("SELECT name FROM agents WHERE id = 'human'").get()?.name;
const versionOf = (db: DatabaseSync) => Number(db.prepare('PRAGMA user_version').get()?.user_version);

function opened(t: TestContext, path: string): DatabaseSync {
  const db = openDatabase(path);
  onEnd(t, () => db.isOpen && db.close());
  return db;
}

function newBase(t: TestContext) {
  const path = join(tempDir(t), 'salas.db');
  return { path, db: opened(t, path) };
}

function earlierBase(t: TestContext, fill: (dir: string) => { db: DatabaseSync } = (dir) => ({ db: openDatabase(join(dir, 'salas.db')) })) {
  const dir = tempDir(t);
  const { db } = fill(dir);
  const earlier = versionOf(db) - 3;
  db.exec(`ALTER TABLE rooms DROP COLUMN changes_mark; ALTER TABLE rooms DROP COLUMN archived; DROP TABLE settings; PRAGMA user_version = ${earlier}`);
  db.close();
  return { dir, path: join(dir, 'salas.db'), earlier };
}

function withVariable(t: TestContext, name: string, value: string | undefined): void {
  const before = process.env[name];
  t.after(() => {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  });
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test('una base nueva nace sin idioma, y con uno solo ofrecido queda en ese sin preguntar', async (t) => {
  for (const only of BOTH) {
    const { db } = newBase(t);
    assert.deepEqual(keptIn(db), []);
    assert.equal(await settleLanguage(db, neverAsked, [only]), only);
    assert.deepEqual(keptIn(db), [only]);
  }
});

test('con varios ofrecidos pregunta una sola vez, y lo elegido vale al reabrir aunque ya no se ofrezca', async (t) => {
  const { db, path } = newBase(t);
  const asked: (readonly InstallLanguage[])[] = [];
  const choose: ChooseLanguage = async (offered) => {
    asked.push(offered);
    return 'en' as const;
  };
  assert.equal(await settleLanguage(db, choose, BOTH), 'en');
  assert.equal(await settleLanguage(db, choose, BOTH), 'en');
  assert.deepEqual(asked, [BOTH]);
  db.close();

  const again = opened(t, path);
  assert.equal(await settleLanguage(again, neverAsked, BOTH), 'en');
  assert.equal(await settleLanguage(again, neverAsked, ['es']), 'en');
  assert.deepEqual(keptIn(again), ['en']);
});

test('en una instalación nueva la persona arranca con un nombre neutro en su idioma, y el que ya tenía no se toca', async (t) => {
  for (const [language, neutral] of [['es', 'Persona'], ['en', 'Person']] as const) {
    const { db } = newBase(t);
    await settleLanguage(db, () => language, BOTH);
    assert.equal(personIn(db), neutral);
    db.exec("UPDATE agents SET name = 'Ada' WHERE id = 'human'");
    await settleLanguage(db, neverAsked, BOTH);
    assert.equal(personIn(db), 'Ada');
  }
  const { path } = earlierBase(t, (dir) => {
    const db = openDatabase(join(dir, 'salas.db'));
    db.exec("UPDATE agents SET name = 'Beto' WHERE id = 'human'");
    return { db };
  });
  const updated = opened(t, path);
  await settleLanguage(updated, neverAsked, BOTH);
  assert.equal(personIn(updated), 'Beto');
});

test('sin una respuesta que valga no queda ningún idioma, y al reabrir vuelve a preguntar', async (t) => {
  const { db, path } = newBase(t);
  const answers: (ChooseLanguage | undefined)[] = [undefined, () => null, async () => null, () => 'prueba' as never, () => 'fr' as never, () => '' as never];
  for (const choose of answers) {
    await assert.rejects(settleLanguage(db, choose, BOTH), (error) => error instanceof LanguageNotChosen && error.message === NOT_CHOSEN);
    assert.deepEqual(keptIn(db), []);
  }
  await assert.rejects(settleLanguage(db, undefined, ['en', 'es']), { message: NOT_CHOSEN.split('\n').toReversed().join('\n') });
  db.close();

  const again = opened(t, path);
  assert.deepEqual(keptIn(again), []);
  assert.equal(await settleLanguage(again, () => 'es', BOTH), 'es');
  assert.deepEqual(keptIn(again), ['es']);
});

test('si otro proceso eligió mientras este esperaba la respuesta, vale lo que quedó guardado', async (t) => {
  const { db, path } = newBase(t);
  const other = opened(t, path);
  const mine = await settleLanguage(
    db,
    async (offered) => {
      assert.equal(await settleLanguage(other, () => 'en', offered), 'en');
      return 'es' as const;
    },
    BOTH,
  );
  assert.equal(mine, 'en');
  assert.deepEqual(keptIn(db), ['en']);

  const racing = newBase(t);
  const second = opened(t, racing.path);
  const answers = await Promise.all([settleLanguage(racing.db, async () => 'es' as const, BOTH), settleLanguage(second, async () => 'en' as const, BOTH)]);
  assert.equal(new Set(answers).size, 1);
  assert.deepEqual(keptIn(second), [answers[0]]);
});

test('una base anterior a la preferencia queda en español sin preguntar, tenga salas, solo un agente o nada', async (t) => {
  const fills = [
    undefined,
    (dir: string) => {
      const base = openRooms(dir);
      base.agents.create('Ana');
      return base;
    },
    (dir: string) => {
      const base = openRooms(dir);
      base.rooms.create('Pruebas');
      return base;
    },
  ];
  for (const fill of fills) {
    const { path } = earlierBase(t, fill);
    const db = opened(t, path);
    assert.deepEqual(keptIn(db), ['es']);
    assert.equal(await settleLanguage(db, neverAsked, BOTH), 'es');
  }
});

test('un respaldo anterior a la preferencia, puesto en lugar de la base, también queda en español', async (t) => {
  const { dir, path, earlier } = earlierBase(t, (at) => {
    const base = openRooms(at);
    base.rooms.create('Pruebas');
    return base;
  });
  openDatabase(path).close();
  const [backup] = readdirSync(join(dir, 'respaldos'));
  assert.match(backup ?? '', new RegExp(`^salas-v${earlier}-`));

  const restored = join(tempDir(t), 'salas.db');
  copyFileSync(join(dir, 'respaldos', backup!), restored);
  const db = opened(t, restored);
  assert.equal(await settleLanguage(db, neverAsked, BOTH), 'es');
  assert.deepEqual(db.prepare('SELECT name FROM rooms').all().map(({ name }) => name), ['Pruebas']);
});

test('un idioma guardado que esta versión no trae no se pisa: no abre, y lo dice en todos', async (t) => {
  for (const value of ['fr', 'prueba', '', 'ES']) {
    const { db } = newBase(t);
    db.prepare("INSERT INTO settings (name, value) VALUES ('language', ?)").run(value);
    for (const offered of [BOTH, ['es'] as const]) {
      await assert.rejects(settleLanguage(db, () => 'es', offered), (error: Error) => !(error instanceof LanguageNotChosen) && error.message === UNKNOWN);
    }
    assert.deepEqual(keptIn(db), [value]);
  }
});

test('el proceso pasa al idioma que quedó guardado, y sin elección sigue como estaba', async (t) => {
  t.after(() => setLanguage('es'));
  const pending = newBase(t);
  await assert.rejects(adoptLanguage(pending.db, () => null, BOTH), LanguageNotChosen);
  assert.equal(currentLanguage(), 'es');

  assert.equal(await adoptLanguage(pending.db, () => 'en', BOTH), 'en');
  assert.equal(currentLanguage(), 'en');

  const spanish = newBase(t);
  assert.equal(await adoptLanguage(spanish.db, neverAsked, ['es']), 'es');
  assert.equal(currentLanguage(), 'es');
});

test('antes de arrancar se puede tomar el idioma guardado sin crear la base, sin migrarla y sin tocarla', async (t) => {
  t.after(() => setLanguage('es'));
  const empty = tempDir(t);
  for (const missing of [join(empty, 'salas.db'), join(empty, 'no-existe', 'salas.db')]) adoptSavedLanguage(missing);
  assert.deepEqual(readdirSync(empty), []);
  assert.equal(currentLanguage(), 'es');

  const english = newBase(t);
  await settleLanguage(english.db, () => 'en', BOTH);
  const untouched = () => [versionOf(english.db), keptIn(english.db)];
  const before = untouched();
  adoptSavedLanguage(english.path);
  assert.equal(currentLanguage(), 'en');
  assert.deepEqual(untouched(), before);
  english.db.close();
  const bytes = readFileSync(english.path);
  setLanguage('es');
  adoptSavedLanguage(english.path);
  assert.equal(currentLanguage(), 'en');
  assert.ok(readFileSync(english.path).equals(bytes));
  setLanguage('es');

  const { path: earlierPath, earlier } = earlierBase(t);
  adoptSavedLanguage(earlierPath);
  const stillEarlier = new DatabaseSync(earlierPath);
  onEnd(t, () => stillEarlier.close());
  assert.equal(versionOf(stillEarlier), earlier);
  assert.equal(currentLanguage(), 'es');

  const pending = newBase(t);
  const unknown = newBase(t);
  unknown.db.prepare("INSERT INTO settings (name, value) VALUES ('language', 'fr')").run();
  const broken = join(tempDir(t), 'salas.db');
  writeFileSync(broken, 'esto no es una base');
  setLanguage('en');
  for (const path of [pending.path, unknown.path, broken]) {
    adoptSavedLanguage(path);
    assert.equal(currentLanguage(), 'en', path);
  }
});

test('lo que se ofrece sale de la lista de la app, salvo que una variable pida otra cosa para probar', (t) => {
  withVariable(t, 'SALAS_IDIOMAS_OFRECIDOS', undefined);
  assert.deepEqual(OFFERED, BOTH);
  assert.deepEqual(offeredLanguages(undefined), OFFERED);
  assert.deepEqual(offeredLanguages('es,en'), BOTH);
  assert.deepEqual(offeredLanguages(' en , es '), BOTH);
  assert.deepEqual(offeredLanguages('en'), ['en']);
  assert.deepEqual(offeredLanguages('en,fr,prueba'), ['en']);
  for (const listed of ['', 'fr', 'prueba', 'ES', 'es en']) assert.deepEqual(offeredLanguages(listed), OFFERED, listed);

  process.env.SALAS_IDIOMAS_OFRECIDOS = 'en';
  assert.deepEqual(offeredLanguages(), ['en']);
  delete process.env.SALAS_IDIOMAS_OFRECIDOS;
  assert.deepEqual(offeredLanguages(), OFFERED);
});

test('quien arranca desde el código elige con una variable, solo entre lo que se ofrece', async (t) => {
  withVariable(t, 'SALAS_IDIOMA', undefined);
  assert.equal(await languageFromEnvironment(BOTH), null);
  for (const [value, offered, chosen] of [
    ['en', BOTH, 'en'],
    ['es', BOTH, 'es'],
    ['en', ['es'], null],
    ['fr', BOTH, null],
    ['EN', BOTH, null],
    ['', BOTH, null],
  ] as const) {
    process.env.SALAS_IDIOMA = value;
    assert.equal(await languageFromEnvironment(offered), chosen, value);
  }

  process.env.SALAS_IDIOMA = 'es';
  const { db } = newBase(t);
  await settleLanguage(db, () => 'en', BOTH);
  assert.equal(await settleLanguage(db, languageFromEnvironment, BOTH), 'en');
});

// Lo que el servidor hace apenas arranca: borrar las imágenes que nadie mandó y cerrar el turno, la corrida y la ronda a ciegas que quedaron abiertos.
function leftovers(dataDir: string) {
  mkdirSync(dataDir, { recursive: true });
  const { db, agents, rooms } = openRooms(dataDir);
  const room = rooms.create('Pruebas');
  const ana = agents.ensureManaged('Ana', 'claude-code', 'haiku');
  rooms.join(room.id, ana);
  db.prepare("UPDATE room_agents SET state = 'thinking' WHERE agent_id = ?").run(ana);
  db.prepare("INSERT INTO repo_runs (id, room_id, command, state, requested_by, repo_version, created_at) VALUES ('abierta', ?, 'npm test', 'running', ?, 1, ?)").run(room.id, ana, '2020-01-01T00:00:00.000Z');
  db.prepare('INSERT INTO attachments (id, room_id, uploaded_by, mime, bytes, sha256, data, created_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)').run('vieja', room.id, 'human', 'image/png', 'x', new Uint8Array([0]), '2020-01-01T00:00:00.000Z');
  const asked = rooms.create('A ciegas');
  for (const agent of [ana, agents.ensureManaged('Beto', 'claude-code', 'haiku')]) rooms.join(asked.id, agent);
  rooms.postMessage({ roomId: asked.id, author: 'human', body: '¿Qué opinan?', clientId: 'a-ciegas', blind: true });
  db.close();
}

function stateOf(dataDir: string) {
  const db = new DatabaseSync(join(dataDir, 'salas.db'));
  try {
    return {
      language: keptIn(db),
      events: db.prepare('SELECT type FROM events ORDER BY seq').all().map(({ type }) => type),
      written: db.prepare('SELECT body FROM events WHERE body IS NOT NULL ORDER BY seq').all().map(({ body }) => body),
      running: db.prepare("SELECT COUNT(*) AS count FROM repo_runs WHERE state = 'running'").get()?.count,
      asked: db.prepare("SELECT seq FROM events WHERE type = 'message' AND author = 'human' AND json_extract(meta, '$.blind') ORDER BY seq").all().map(({ seq }) => seq),
      ended: db.prepare("SELECT json_extract(meta, '$.blindEnd') AS question FROM events WHERE type = 'notice' ORDER BY seq").all().map(({ question }) => question),
      images: db.prepare('SELECT id FROM attachments').all().map(({ id }) => id),
      thinking: db.prepare("SELECT COUNT(*) AS count FROM room_agents WHERE state = 'thinking'").get()?.count,
    };
  } finally {
    db.close();
  }
}

const refuses = (port: number) => assert.rejects(fetch(`http://127.0.0.1:${port}/api/language`), TypeError);

type Started = Awaited<ReturnType<typeof startServer>>;

// Un servidor que queda escuchando deja colgada la corrida: se cierra al terminar la prueba, también si arrancó cuando no debía.
function starting(t: TestContext, options: Parameters<typeof startServer>[0]): Promise<Started> {
  let started: Started | undefined;
  onEnd(t, () => started?.close());
  return startServer(options).then((server) => (started = server));
}

async function doesNotStart(t: TestContext, options: Parameters<typeof startServer>[0]): Promise<void> {
  const outcome = await starting(t, options).then(() => 'arrancó', (error: unknown) => error);
  assert.ok(outcome instanceof LanguageNotChosen, String(outcome));
}

test('sin idioma el servidor no arranca: no escucha, no crea nada más y deja la base como estaba', async (t) => {
  const dataDir = join(tempDir(t), 'datos');
  const port = await freePort();
  const remotePort = await freePort();
  await doesNotStart(t, { dataDir, port, remotePort, offeredLanguages: BOTH });
  assert.deepEqual(readdirSync(dataDir), ['salas.db']);
  await refuses(port);
  await refuses(remotePort);
  // En Windows no se puede borrar una base que quedó abierta.
  rmSync(dataDir, { recursive: true });

  leftovers(dataDir);
  const before = stateOf(dataDir);
  assert.deepEqual(before, { language: [], events: before.events, written: before.written, images: ['vieja'], thinking: 1, running: 1, asked: before.asked, ended: [] });
  await doesNotStart(t, { dataDir, port, remotePort, offeredLanguages: BOTH, chooseLanguage: () => null });
  assert.deepEqual(stateOf(dataDir), before);
  await refuses(port);
  assert.equal(currentLanguage(), 'es');
});

test('mientras espera la respuesta no escucha ni toca la base, y con ella abre en ese idioma y cierra en él lo que había quedado abierto', async (t) => {
  t.after(() => setLanguage('es'));
  const dataDir = join(tempDir(t), 'datos');
  leftovers(dataDir);
  const before = stateOf(dataDir);
  const port = await freePort();

  const { promise: asked, resolve: wasAsked } = Promise.withResolvers<(language: InstallLanguage | null) => void>();
  const server = starting(t, { dataDir, port, offeredLanguages: BOTH, chooseLanguage: (offered) => {
    assert.deepEqual(offered, BOTH);
    return new Promise((answer) => wasAsked(answer));
  } });
  const answer = await Promise.race([asked, server.then(() => assert.fail('Arrancó sin preguntar.'))]);
  // Si la prueba falla con la pregunta abierta, hay que contestarla: si no, la base queda abierta y no se puede borrar.
  onEnd(t, async () => {
    answer(null);
    await server.catch(() => null);
  });
  await refuses(port);
  assert.deepEqual(stateOf(dataDir), before);

  answer('en');
  await server;
  const reply = await fetch(`http://127.0.0.1:${port}/api/language`);
  assert.deepEqual([await reply.json(), reply.headers.get('cache-control')], [{ language: 'en' }, 'no-store']);
  assert.equal(currentLanguage(), 'en');
  const after = stateOf(dataDir);
  assert.deepEqual([after.language, after.images, after.thinking, after.running], [['en'], [], 0, 0]);
  assert.deepEqual(after.events.slice(before.events.length), ['turn_end', 'notice', 'run_end']);
  assert.deepEqual(after.written.slice(before.written.length), [
    "Ana's turn was interrupted because the app closed.",
    'The blind round ended because the app closed. No one answered.',
    '“npm test” was interrupted because the app closed.',
  ]);
  assert.deepEqual([before.asked.length, before.ended, after.ended], [1, [], before.asked]);
});

test('con el idioma ya guardado arranca en ese sin preguntar, aunque ya no se ofrezca', async (t) => {
  t.after(() => setLanguage('es'));
  const dataDir = tempDir(t);
  const db = openDatabase(join(dataDir, 'salas.db'));
  await settleLanguage(db, () => 'en', BOTH);
  db.close();

  const port = await freePort();
  await starting(t, { dataDir, port, offeredLanguages: ['es'], chooseLanguage: neverAsked });
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${port}/api/language`)).json(), { language: 'en' });
  assert.equal(currentLanguage(), 'en');
  assert.deepEqual(stateOf(dataDir).language, ['en']);
});

test('con un solo idioma ofrecido, una instalación nueva arranca en ese sin preguntar', async (t) => {
  const dataDir = join(tempDir(t), 'datos');
  const port = await freePort();
  withVariable(t, 'SALAS_IDIOMAS_OFRECIDOS', 'es');
  await starting(t, { dataDir, port, chooseLanguage: neverAsked });
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${port}/api/language`)).json(), { language: 'es' });
  assert.deepEqual(stateOf(dataDir).language, ['es']);
});

test('la pantalla recibe el idioma en que escribe el servidor', async (t) => {
  t.after(() => setLanguage('es'));
  const { origin } = await startApp(t);
  const asked = async () => (await fetch(`${origin}/api/language`)).json();
  assert.deepEqual(await asked(), { language: 'es' });
  setLanguage('en');
  assert.deepEqual(await asked(), { language: 'en' });
});
