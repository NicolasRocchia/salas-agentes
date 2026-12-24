import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, linkSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { listFiles } from '../src/server/git.ts';
import { hash, inspect } from '../src/server/publish.ts';
import { isExcluded, openHooks, openListed, Repos } from '../src/server/repo.ts';
import type { Turn } from '../src/server/rooms.ts';
import { MAX_RESPONSE_BYTES, sizeOf } from '../src/server/response.ts';
import { texts } from '../src/shared/texts/index.ts';
import { tempDir, until } from './helpers.ts';
import { setUp as setUpRoom, type FakeTurn, type Json } from './moderator-setup.ts';

function write(root: string, path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function makeRepo(t: TestContext, files: Record<string, string | Uint8Array> = {}) {
  const base = realpathSync.native(tempDir(t));
  const root = join(base, 'repo');
  mkdirSync(root);
  execFileSync('git', ['init', '-q', root]);
  for (const [path, content] of Object.entries(files)) write(root, path, content);
  return { base, root };
}

async function setUp(t: TestContext, files?: Record<string, string | Uint8Array>) {
  const started = await setUpRoom(t);
  const { app, host, origin, room, moderator, adapter, say, ended, events } = started;
  const { base, root } = makeRepo(t, files);
  const ana = started.addAgent('Ana');
  moderator.setRepo(room.id, root);
  let turns = 0;
  const inTurn = async (work: (turn: FakeTurn) => Promise<unknown>) => {
    let failure: unknown;
    adapter.scripts.push(async (turn) => {
      await work(turn).catch((error) => (failure = error));
      await turn.say('listo');
    });
    const before = events('turn_end').length;
    say(`@Ana vuelta ${++turns}`);
    await ended(before + 1);
    if (failure) throw failure;
  };
  const setRepo = (path: string | null) =>
    app.inject({ method: 'PUT', url: `/api/rooms/${room.id}/repo`, headers: { host, origin }, payload: { path } });
  return { ...started, base, root, ana, inTurn, setRepo };
}

test('un agente lista, busca y lee, y queda registrado qué archivos consultó', async (t) => {
  const { inTurn, events, adapter, root } = await setUp(t, {
    '.gitignore': 'dist/\n',
    'src/diseño.ts': 'uno\r\nconst Clave = 2;\r\ntres',
    'src/otro.ts': 'nada',
    'dist/salida.js': 'clave',
  });
  await inTurn(async (turn) => {
    assert.deepEqual(await turn.call('repo_list', {}), {
      files: ['.gitignore', 'src/diseño.ts', 'src/otro.ts'],
      has_more: false,
    });
    assert.deepEqual((await turn.call('repo_list', { path: 'SRC\\' })).files, ['src/diseño.ts', 'src/otro.ts']);
    assert.deepEqual((await turn.call('repo_search', { query: 'clave' })).matches, [
      { path: 'src/diseño.ts', line: 2, text: 'const Clave = 2;' },
    ]);
    const read = await turn.call('repo_read', { path: './src/otro.ts' });
    assert.equal(read.content, 'nada');
    assert.equal((await turn.call('repo_read', { path: 'src/diseño.ts', from_line: 2 })).content, 'const Clave = 2;\ntres');
  });
  assert.deepEqual(events('turn_end')[0]!.repoFiles, ['src/diseño.ts', 'src/otro.ts']);
  assert.ok(adapter.turns[0]!.request.prompt.includes(JSON.stringify(root)));
});

test('nada de afuera ni excluido se lista, se encuentra o se lee', async (t) => {
  const { base, root, inTurn } = await setUp(t, {
    'a.ts': 'bien',
    '.env': 'SECRETO',
    'sub/.env.local': 'SECRETO',
    'clave.pem': 'SECRETO',
    'ignorado.txt': 'SECRETO',
    '.gitignore': 'ignorado.txt',
  });
  execFileSync('git', ['-C', root, 'add', '-f', '.env']);
  write(base, 'fuera/s.txt', 'SECRETO');
  write(base, 'repo-vecino/s.txt', 'SECRETO');
  symlinkSync(join(base, 'fuera'), join(root, 'junction'), 'junction');
  linkSync(join(base, 'fuera/s.txt'), join(root, 'duro.txt'));
  let links = ['junction/s.txt', 'duro.txt'];
  try {
    symlinkSync(join(base, 'fuera/s.txt'), join(root, 'simbolico.txt'));
    symlinkSync(join(root, 'ignorado.txt'), join(root, 'interno.txt'));
    links = [...links, 'simbolico.txt', 'interno.txt'];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
  }
  await inTurn(async (turn) => {
    assert.deepEqual((await turn.call('repo_list', {})).files, ['.gitignore', 'a.ts']);
    assert.deepEqual((await turn.call('repo_search', { query: 'secreto' })).matches, []);
    for (const path of [
      ...links,
      '../fuera/s.txt',
      '../repo-vecino/s.txt',
      'src/../../fuera/s.txt',
      join(base, 'fuera/s.txt'),
      '//localhost/c$/Windows/win.ini',
      '.env',
      '.ENV',
      '.env::$DATA',
      'a.ts::$DATA',
      'sub/.env.local',
      'clave.pem',
      'ignorado.txt',
      '.git/config',
      'NUL',
    ]) {
      assert.equal((await turn.call('repo_read', { path })).error, texts().errors.repo_file_missing, path);
    }
  });
});

test('las exclusiones miran cada parte de la ruta, sin distinguir mayúsculas', () => {
  for (const path of ['.Git/config', 'x/.ENV.production', 'prod.env', 'a/ID_RSA', 'b/cert.PFX', 'salas-data/salas.db', '.npmrc']) {
    assert.ok(isExcluded(path), path);
  }
  for (const path of ['.env.example', 'env.ts', 'src/environment.ts', '.github/a.yml', 'keyboard.ts', '.gitignore']) {
    assert.ok(!isExcluded(path), path);
  }
});

test('en Mac lee los archivos con acentos descompuestos', { skip: process.platform !== 'darwin' }, async (t) => {
  const { root } = makeRepo(t, { ['reposición/ñandú.txt'.normalize('NFD')]: 'x' });
  const [path] = await listFiles(root);
  const opened = await openListed(root, path!);
  assert.ok(opened);
  await opened.file.close();
  const steps = [{ path: path!, before: hash('x'), after: null }];
  assert.equal(inspect(root, steps[0]!), null);
});

test('no ejecuta un git.exe que traiga el repo', { skip: process.platform !== 'win32' }, async (t) => {
  const { root } = makeRepo(t, { 'a.ts': 'x' });
  copyFileSync(join(process.env.SystemRoot!, 'System32', 'hostname.exe'), join(root, 'git.exe'));
  const name = Object.keys(process.env).find((key) => key.toLowerCase() === 'nodefaultcurrentdirectoryinexepath');
  const value = name && process.env[name];
  if (name) delete process.env[name];
  t.after(() => {
    if (name) process.env[name] = value;
  });
  assert.ok((await listFiles(root)).includes('a.ts'));
});

test('lo que no entra se sigue con cursor, sin saltear ni repetir', async (t) => {
  const many = Object.fromEntries(Array.from({ length: 1005 }, (_, index) => [`f${String(index).padStart(4, '0')}.txt`, 'x']));
  const lines = Array.from({ length: 3000 }, (_, index) => `linea "${index}" ${'y'.repeat(20)}`);
  const { inTurn } = await setUp(t, { ...many, 'z/largo.txt': lines.join('\n'), 'z/ancho.txt': `"${'"'.repeat(60_000)}\nfin` });
  await inTurn(async (turn) => {
    const first = await turn.call('repo_list', {});
    const second = await turn.call('repo_list', { cursor: first.next_cursor });
    assert.equal(first.files.length, 1000);
    assert.equal(second.has_more, false);
    assert.equal(new Set([...first.files, ...second.files]).size, 1007);

    const read: string[] = [];
    let next: number | undefined = 1;
    while (next) {
      const part: Json = await turn.call('repo_read', { path: 'z/largo.txt', from_line: next });
      assert.ok(sizeOf(part) <= MAX_RESPONSE_BYTES);
      read.push(part.content);
      next = part.next_line;
    }
    assert.equal(read.join('\n'), lines.join('\n'));
  });
  await inTurn(async (turn) => {
    const wide = await turn.call('repo_read', { path: 'z/ancho.txt' });
    assert.ok(sizeOf(wide) <= MAX_RESPONSE_BYTES);
    assert.match(wide.note, /demasiado larga/);
    assert.equal((await turn.call('repo_read', { path: 'z/ancho.txt', from_line: wide.next_line })).content, 'fin');

    const found: number[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 3; page++) {
      const part = await turn.call('repo_search', { query: 'LINEA "1', path: 'z', ...(cursor && { cursor }) });
      found.push(...part.matches.map((match: Json) => match.line));
      cursor = part.next_cursor;
    }
    const expected = lines.flatMap((line, index) => (line.includes('linea "1') ? [index + 1] : []));
    assert.deepEqual(found, expected.slice(0, 300));
  });
});

test('el fragmento de una coincidencia lleva hasta 200 posiciones de la línea, sin partir un carácter visible en ninguna punta', async (t) => {
  const { inTurn } = await setUp(t, {
    'a-corta.txt': 'una AGUJA sola',
    'b-comienzo.txt': `AGUJA${'x'.repeat(300)}`,
    'c-final.txt': `${'x'.repeat(300)}AGUJA`,
    'd-emoji.txt': `${'a'.repeat(39)}🐝${'b'.repeat(59)}AGUJA${'c'.repeat(134)}🇦🇷${'d'.repeat(20)}`,
    'e-tilde.txt': `${'a'.repeat(39)}e\u0301${'b'.repeat(59)}AGUJA${'c'.repeat(135)}e\u0301${'d'.repeat(20)}`,
  });
  await inTurn(async (turn) => {
    assert.deepEqual((await turn.call('repo_search', { query: 'aguja' })).matches.map((match: Json) => match.text), [
      'una AGUJA sola',
      `AGUJA${'x'.repeat(195)}…`,
      `…${'x'.repeat(195)}AGUJA`,
      `…${'b'.repeat(59)}AGUJA${'c'.repeat(134)}…`,
      `…${'b'.repeat(59)}AGUJA${'c'.repeat(135)}…`,
    ]);
  });
});

test('rechaza binarios y archivos enormes, y frena al llegar al tope del turno', async (t) => {
  const { inTurn, moderator, rooms, changes } = await setUp(t, {
    'binario.bin': new Uint8Array([1, 0, 2]),
    'enorme.txt': 'a'.repeat(1_000_001),
    'latino.txt': Buffer.from('a\xf1o', 'latin1'),
    'medio.txt': Array.from({ length: 9000 }, () => 'x'.repeat(50)).join('\n'),
  });
  const repos = new Repos(rooms, changes);
  await inTurn(async (turn) => {
    const real = moderator.turnByToken(turn.request.token)!;
    assert.equal((await turn.call('repo_read', { path: 'binario.bin' })).error, texts().errors.repo_file_not_text);
    assert.equal((await turn.call('repo_read', { path: 'enorme.txt' })).error, texts().errors.repo_file_too_large);
    await assert.rejects(repos.read(real, { path: 'binario.bin' }), { statusCode: 409, code: 'repo_file_not_text' });
    await assert.rejects(repos.read(real, { path: 'enorme.txt' }), { statusCode: 409, code: 'repo_file_too_large' });
    assert.equal((await turn.call('repo_read', { path: 'latino.txt' })).content, 'año');
    assert.equal((await turn.call('repo_search', { query: 'nada' })).skipped_files, 2);
    const errors: string[] = [];
    for (let index = 0; index < 8; index++) {
      const { error } = await turn.call('repo_read', { path: 'medio.txt' });
      if (error) errors.push(error);
    }
    assert.ok(errors.length >= 1 && errors.length <= 3, String(errors.length));
    assert.equal(errors[0]!, texts().errors.repo_read_full);
    await assert.rejects(repos.read(real, { path: 'latino.txt' }), { statusCode: 409, code: 'repo_read_full' });
  });
});

test('cada rechazo de leer el repo lleva su código y su estado', async (t) => {
  const { base, root, db, room, rooms, changes, moderator, inTurn } = await setUp(t, { 'uno.txt': 'sola', 'tres.txt': 'a\nb\nc' });
  write(base, 'fuera.txt', 'x');
  linkSync(join(base, 'fuera.txt'), join(root, 'duro.txt'));
  const other = makeRepo(t, { 'b.ts': 'B' });
  const repos = new Repos(rooms, changes);
  // Desde la pantalla, cambiar el repo corta antes el turno: acá se cambia por debajo para llegar a estas defensas.
  const setRepo = (path: string | null) => void db.prepare('UPDATE rooms SET repo = ? WHERE id = ?').run(path, room.id);
  t.after(() => {
    openHooks.afterOpen = () => {};
  });
  const refuses = (act: () => unknown, statusCode: number, code: string, values?: object) =>
    assert.rejects(async () => act(), { statusCode, code, ...(values && { values }) }, code);
  let finished: Turn | undefined;
  await inTurn(async (turn) => {
    const real = moderator.turnByToken(turn.request.token)!;
    finished = real;
    const told = async (tool: string, args: Json) => (await turn.call(tool, args)).error;

    assert.equal(await told('repo_list', { path: 'nada' }), texts().errors.repo_path_empty);
    await refuses(() => repos.list(real, { path: 'nada' }), 404, 'repo_path_empty');
    await refuses(() => repos.search(real, { query: 'x', path: 'nada' }), 404, 'repo_path_empty');
    assert.equal(await told('repo_search', { query: 'x', cursor: 'sin número' }), texts().errors.repo_cursor_invalid);
    await refuses(() => repos.search(real, { query: 'x', cursor: 'sin número' }), 400, 'repo_cursor_invalid');

    assert.equal(await told('repo_read', { path: 'tres.txt', from_line: 4 }), 'El archivo tiene 3 líneas.');
    assert.equal(await told('repo_read', { path: 'uno.txt', from_line: 2 }), 'El archivo tiene 1 línea.');
    await refuses(() => repos.read(real, { path: 'tres.txt', from_line: 4 }), 400, 'repo_file_lines', { count: 3 });
    await refuses(() => repos.read(real, { path: 'no-existe.txt' }), 404, 'repo_file_missing');
    await refuses(() => repos.read(real, { path: 'duro.txt' }), 409, 'repo_file_missing');
    await refuses(() => repos.requireEditable(real), 409, 'repo_not_editor');

    openHooks.afterOpen = () => setRepo(other.root);
    assert.equal(await told('repo_read', { path: 'uno.txt' }), texts().errors.repo_changed_meanwhile);
    setRepo(root);
    await refuses(() => repos.read(real, { path: 'uno.txt' }), 409, 'repo_changed_meanwhile');
    openHooks.afterOpen = () => {};

    setRepo(null);
    await refuses(() => repos.list(real, {}), 409, 'room_without_repo');
    await refuses(() => repos.requireReadable(real), 409, 'room_without_repo');
    await refuses(() => repos.requireEditable(real), 409, 'repo_not_editor');
    setRepo(root);
  });
  await refuses(() => repos.read(finished!, { path: 'uno.txt' }), 409, 'turn_over');
});

test('cambiar el repo corta el turno y no deja que vuelva la sesión anterior', async (t) => {
  const { rooms, room, moderator, adapter, say, ended, events, ana, inTurn, setRepo } = await setUp(t, { 'a.ts': 'A' });
  const other = makeRepo(t, { 'b.ts': 'B' });
  await inTurn(async () => {});
  assert.equal(rooms.session(room.id, ana), 'sesion-1');

  let late: Json = {};
  adapter.scripts.push(async (turn) => {
    await turn.aborted();
    late = await turn.call('repo_read', { path: 'b.ts' });
    return { ok: false, exitCode: null };
  });
  say('@Ana leé');
  await until(() => adapter.turns.length === 2);
  assert.equal((await setRepo(other.root)).json().repo, other.root);
  await ended(2);
  assert.deepEqual(late, { status: 401 });
  assert.match(events('turn_end')[1]!.body!, /cambió el acceso al repo/);
  assert.equal(rooms.session(room.id, ana), null);
  assert.equal(events('repo').length, 2);

  await inTurn(async (turn) => {
    assert.equal(turn.request.sessionId, null);
    assert.deepEqual((await turn.call('repo_list', {})).files, ['b.ts']);
  });
  moderator.setRepo(room.id, other.root);
  assert.equal(rooms.session(room.id, ana), 'sesion-1');
});

test('sin repo no hay tools, y quitarlo durante una lectura impide entregarla', async (t) => {
  const { rooms, room, moderator, adapter, say, ended, inTurn, setRepo } = await setUp(t, { 'a.ts': 'A' });
  let outcome: Promise<Json> | undefined;
  adapter.scripts.push(async (turn) => {
    outcome = turn.call('repo_read', { path: 'a.ts' });
    await turn.aborted();
    return { ok: false, exitCode: null };
  });
  const find = rooms.find.bind(rooms);
  let reads = 0;
  t.mock.method(rooms, 'find', (reference: string) => {
    const found = find(reference);
    if (new Error().stack!.includes('#authorize') && ++reads === 1) setImmediate(() => moderator.setRepo(room.id, null));
    return found;
  });
  say('@Ana leé');
  await until(() => adapter.turns.length === 1);
  await ended(1);
  assert.equal((await outcome!).error, texts().errors.turn_over);
  t.mock.restoreAll();

  await inTurn(async (turn) => {
    assert.match(turn.request.prompt, /no tiene un repo asociado/);
    await assert.rejects(turn.call('repo_list', {}));
  });
  assert.equal((await setRepo(null)).statusCode, 200);
});

test('solo acepta carpetas de Git, y avisa si después desaparece', async (t) => {
  const { base, root, inTurn, setRepo } = await setUp(t, { 'src/a.ts': 'A' });
  mkdirSync(join(base, 'suelta'));
  for (const path of ['', 'relativa', join(base, 'no-existe'), join(base, 'suelta'), join(root, 'src/a.ts'), join(root, '.git')]) {
    assert.equal((await setRepo(path)).statusCode, 400, path);
  }
  assert.equal((await setRepo(`"${join(root, 'src')}"`)).json().repo, join(root, 'src'));
  await inTurn(async (turn) => assert.deepEqual((await turn.call('repo_list', {})).files, ['a.ts']));
  rmSync(root, { recursive: true, force: true });
  await inTurn(async (turn) => assert.equal((await turn.call('repo_list', {})).error, texts().errors.repo_unreadable));
});
