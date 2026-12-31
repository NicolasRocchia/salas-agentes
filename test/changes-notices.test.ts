import assert from 'node:assert/strict';
import childProcess, { type SpawnSyncOptions } from 'node:child_process';
import { rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Changes } from '../src/server/changes.ts';
import { hash } from '../src/server/publish.ts';
import { setLanguage } from '../src/shared/texts/index.ts';
import { setUp } from './commit-setup.ts';

type Told = [type: string, body: string];

const REPO = 'C:\\Salas\\repo';
const COMMIT = '1a2b3c4';

// La carpeta, el identificador de cada commit y el resumen que imprime Git cambian de una corrida a otra. El identificador solo se iguala si es el del commit que lleva ese título.
async function inRepo(t: TestContext, files: Record<string, string>) {
  const set = await setUp(t, files);
  const { rooms, room, root, git, inTurn, edit } = set;
  const told = (...kinds: string[]) => {
    const titles = new Map(git('log', '--format=%H %s').split('\n').map((line) => [line.slice(0, 7), line.slice(41)]));
    const named = (id: string, title: string, text: string, whole: string) => (titles.get(id) === title ? text : whole);
    return rooms
      .eventsSince(room.id, 0)
      .filter(({ type }) => kinds.includes(type))
      .map(({ type, body }): Told => [
        type,
        body!
          .replaceAll(root, REPO)
          .replace(/ ([0-9a-f]{7}): “([^”]*)”/, (whole: string, id: string, title: string) => named(id, title, ` ${COMMIT}: “${title}”`, whole))
          .replace(/"\[main ([0-9a-f]{7})\] ([^\\"]*)\\n[^"]*"/, (whole: string, id: string, title: string) => named(id, title, `"[main ${COMMIT}] ${title}…"`, whole)),
      ]);
  };
  const change = (...edits: [path: string, from: string, to: string][]) =>
    inTurn(async (turn) => {
      for (const [path, from, to] of edits) assert.equal((await edit(turn, path, from, to)).error, undefined, path);
    });
  return { ...set, told, change };
}

async function whileGitHangs<T>(t: TestContext, command: string, printed: string, work: () => Promise<T>): Promise<T> {
  const spawn = childProcess.spawnSync;
  const cut = {
    pid: 0,
    output: [null, Buffer.alloc(0), Buffer.from(printed)],
    stdout: Buffer.alloc(0),
    stderr: Buffer.from(printed),
    status: null,
    signal: 'SIGTERM',
    error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }),
  };
  const mocked = t.mock.method(childProcess, 'spawnSync', (file: string, args: string[], options: SpawnSyncOptions) =>
    args.includes(command) ? cut : spawn(file, args, options),
  );
  syncBuiltinESMExports();
  try {
    return await work();
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
}

async function appliedTold(t: TestContext): Promise<Told[]> {
  const { change, view, request, events, ended, moderator, rooms, room, told } = await inRepo(t, { 'a.txt': '0\n', 'src/b.txt': '0\n' });
  const ana = rooms.find(room.id).editor!;
  const post = async (action: string, payload: object = {}) => {
    const { token } = await view();
    const turns = events('turn_end').length;
    assert.equal((await request('POST', `changes/${action}`, { token, ...payload })).status, 200);
    return turns;
  };

  await change(['a.txt', '0', '1'], ['src/b.txt', '0', '1']);
  moderator.stop(room.id);
  await post('apply');

  await change(['a.txt', '1', '2']);
  moderator.setMuted(room.id, ana, true);
  await post('apply');
  moderator.setMuted(room.id, ana, false);

  await change(['a.txt', '2', '3']);
  rooms.setPaused(room.id, true);
  const paused = await post('apply');
  moderator.resume(room.id);
  await ended(paused + 1);

  await change(['a.txt', '3', '4']);
  await ended((await post('apply')) + 1);

  await change(['a.txt', '4', '5'], ['src/b.txt', '1', '5']);
  await post('discard', { path: 'src/b.txt' });
  await post('discard');

  await change(['a.txt', '4', '6']);
  moderator.setEditor(room.id, null);
  await post('apply');

  return told('repo_apply', 'repo_discard');
}

test('cada aviso de aplicar y de descartar cambios queda entero en el registro', async (t) => {
  assert.deepEqual(await appliedTold(t), [
    ['repo_apply', 'Se aplicaron los cambios de 2 archivos en la carpeta del repo, sin commitear. Para que Ana siga, escribile.'],
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo, sin commitear. Ana está en silencio.'],
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo, sin commitear. Ana sigue cuando reanudes la sala.'],
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo, sin commitear. Le toca a Ana.'],
    ['repo_discard', 'Se descartaron los cambios de src/b.txt.'],
    ['repo_discard', 'Se descartaron los cambios del repo.'],
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo, sin commitear.'],
  ]);
});

test('con la instalación en inglés, cada aviso de aplicar y de descartar cambios queda escrito en inglés', async (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.deepEqual(await appliedTold(t), [
    ['repo_apply', 'The changes to 2 files were applied to the repo folder, without committing. Write to Ana so it can keep going.'],
    ['repo_apply', 'The changes to 1 file were applied to the repo folder, without committing. Ana is muted.'],
    ['repo_apply', 'The changes to 1 file were applied to the repo folder, without committing. Ana keeps going when you resume the room.'],
    ['repo_apply', "The changes to 1 file were applied to the repo folder, without committing. It's Ana's turn."],
    ['repo_discard', 'The changes to src/b.txt were discarded.'],
    ['repo_discard', 'The changes to the repo were discarded.'],
    ['repo_apply', 'The changes to 1 file were applied to the repo folder, without committing.'],
  ]);
});

async function commitsTold(t: TestContext): Promise<Told[]> {
  const { change, inTurn, create, remove, commit, write, git, root, db, events, ended, moderator, rooms, room, told } = await inRepo(t, { 'a.txt': '0\n', 'b.txt': '0\n' });
  const hook = (name: string, ...lines: string[]) => write(`.git/hooks/${name}`, ['#!/bin/sh', ...lines, ''].join('\n'));
  const committed = async (message: string) => {
    const turns = events('turn_end').length;
    assert.equal((await commit(message)).status, 200);
    return turns;
  };
  const keep = () => {
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'lo que quedó aplicado');
  };

  await change(['a.txt', '0', '1']);
  await ended((await committed('feat: sale bien\n\nCon su cuerpo.')) + 1);

  hook('pre-commit', 'exit 1');
  await change(['a.txt', '1', '2']);
  await ended((await committed('feat: falla sin decir nada')) + 1);
  keep();

  hook('pre-commit', `echo 'no pasa: "entre comillas" y {output}'`, 'echo "y sigue"', 'exit 1');
  await change(['a.txt', '2', '3'], ['b.txt', '0', '3']);
  await ended((await committed('feat: falla')) + 1);
  rmSync(join(root, '.git/hooks/pre-commit'));
  keep();

  hook('commit-msg', 'echo "otro mensaje" > "$1"');
  await change(['a.txt', '3', '4']);
  await ended((await committed('feat: con otro mensaje')) + 1);
  rmSync(join(root, '.git/hooks/commit-msg'));

  write('suelto.txt', 'x\n');
  await inTurn(async (turn) => assert.equal((await remove(turn, 'suelto.txt')).error, undefined));
  await ended((await committed('chore: borra lo suelto')) + 1);

  await change(['a.txt', '4', '5']);
  await ended((await whileGitHangs(t, 'commit', 'hook: sigo esperando\n', () => committed('feat: tarda'))) + 1);
  keep();

  await inTurn(async (turn) => assert.equal((await create(turn, 'nuevo.txt')).error, undefined));
  await ended((await whileGitHangs(t, 'add', '', () => committed('feat: suma un archivo'))) + 1);
  keep();

  await change(['b.txt', '3', '9']);
  moderator.stop(room.id);
  await committed('feat: con la sala detenida');

  const head = git('rev-parse', 'HEAD');
  const interrupted = () => {
    db.prepare('INSERT INTO repo_commits VALUES (?, ?, ?, ?, ?)').run('abcd1234', room.id, rooms.find(room.id).repo, head, 'feat: a medias\n\nCon su cuerpo.');
    new Changes(db, rooms).recover();
  };
  interrupted();
  write('a.txt', '7\n');
  git('commit', '-q', '-am', 'feat: a medias\n\nCon su cuerpo.');
  interrupted();
  write('a.txt', '8\n');
  git('commit', '-q', '-am', 'otra cosa');
  interrupted();

  return told('repo_apply', 'repo_commit', 'notice');
}

test('cada aviso de un commit queda entero en el registro', async (t) => {
  const left = 'No se commiteó. Los cambios quedaron aplicados en tu carpeta, sin commitear.';
  assert.deepEqual(await commitsTold(t), [
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo.'],
    ['repo_commit', 'Se commiteó 1a2b3c4: “feat: sale bien”. Le toca a Ana.'],
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo.'],
    ['notice', `${left} El mensaje era: “feat: falla sin decir nada”. Le toca a Ana.`],
    ['repo_apply', 'Se aplicaron los cambios de 2 archivos en la carpeta del repo.'],
    ['notice', `${left} El mensaje era: “feat: falla”. Esto dijo Git (datos): "no pasa: \\"entre comillas\\" y {output}\\ny sigue" Le toca a Ana.`],
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo.'],
    ['notice', 'No pude confirmar si el commit se hizo. Miralo con git log antes de commitear de nuevo. El mensaje era: “feat: con otro mensaje”. Esto dijo Git (datos): "[main 1a2b3c4] otro mensaje…" Le toca a Ana.'],
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo.'],
    ['notice', `${left} El mensaje era: “chore: borra lo suelto”. Esto dijo Git (datos): "Los cambios eran de archivos que Git no seguía." Le toca a Ana.`],
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo.'],
    ['notice', `${left} El mensaje era: “feat: tarda”. Esto dijo Git (datos): "Git no terminó en 60 segundos.\\nhook: sigo esperando" Le toca a Ana.`],
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo.'],
    ['notice', `${left} El mensaje era: “feat: suma un archivo”. Esto dijo Git (datos): "Git no terminó en 5 segundos." Le toca a Ana.`],
    ['repo_apply', 'Se aplicaron los cambios de 1 archivo en la carpeta del repo.'],
    ['repo_commit', 'Se commiteó 1a2b3c4: “feat: con la sala detenida”. Para que Ana siga, escribile.'],
    ['notice', 'No se commiteó. La app se cerró mientras commiteaba y el commit no está en la rama actual: revisá tu carpeta y la pestaña Cambios. El mensaje era: “feat: a medias\n\nCon su cuerpo.”.'],
    ['repo_commit', 'Se commiteó 1a2b3c4: “feat: a medias”.'],
    ['notice', 'No pude confirmar si el commit se hizo. Miralo con git log antes de commitear de nuevo. El mensaje era: “feat: a medias\n\nCon su cuerpo.”.'],
  ]);
});

test('con la instalación en inglés, cada aviso de un commit queda escrito en inglés', async (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const left = "The commit wasn't made. The changes are still applied in your folder, uncommitted.";
  assert.deepEqual(await commitsTold(t), [
    ['repo_apply', 'The changes to 1 file were applied to the repo folder.'],
    ['repo_commit', "Committed 1a2b3c4: “feat: sale bien”. It's Ana's turn."],
    ['repo_apply', 'The changes to 1 file were applied to the repo folder.'],
    ['notice', `${left} The message was: “feat: falla sin decir nada”. It's Ana's turn.`],
    ['repo_apply', 'The changes to 2 files were applied to the repo folder.'],
    ['notice', `${left} The message was: “feat: falla”. This is what Git said (data): "no pasa: \\"entre comillas\\" y {output}\\ny sigue" It's Ana's turn.`],
    ['repo_apply', 'The changes to 1 file were applied to the repo folder.'],
    ['notice', `Salas couldn't confirm whether the commit was made. Check with git log before committing again. The message was: “feat: con otro mensaje”. This is what Git said (data): "[main 1a2b3c4] otro mensaje…" It's Ana's turn.`],
    ['repo_apply', 'The changes to 1 file were applied to the repo folder.'],
    ['notice', `${left} The message was: “chore: borra lo suelto”. This is what Git said (data): "The changes were to files that Git wasn't tracking." It's Ana's turn.`],
    ['repo_apply', 'The changes to 1 file were applied to the repo folder.'],
    ['notice', `${left} The message was: “feat: tarda”. This is what Git said (data): "Git didn't finish in 60 seconds.\\nhook: sigo esperando" It's Ana's turn.`],
    ['repo_apply', 'The changes to 1 file were applied to the repo folder.'],
    ['notice', `${left} The message was: “feat: suma un archivo”. This is what Git said (data): "Git didn't finish in 5 seconds." It's Ana's turn.`],
    ['repo_apply', 'The changes to 1 file were applied to the repo folder.'],
    ['repo_commit', 'Committed 1a2b3c4: “feat: con la sala detenida”. Write to Ana so it can keep going.'],
    ['notice', "The commit wasn't made. The app closed while it was committing, and the commit isn't on the current branch: check your folder and the Changes tab. The message was: “feat: a medias\n\nCon su cuerpo.”."],
    ['repo_commit', 'Committed 1a2b3c4: “feat: a medias”.'],
    ['notice', "Salas couldn't confirm whether the commit was made. Check with git log before committing again. The message was: “feat: a medias\n\nCon su cuerpo.”."],
  ]);
});

test('de lo que imprimió Git quedan las últimas 1.500 posiciones, sin partir un carácter visible', async (t) => {
  const { change, commit, write, events } = await inRepo(t, { 'a.txt': '0\n' });
  write('.git/hooks/pre-commit', `#!/bin/sh\necho '🐝${'x'.repeat(1_499)}'\nexit 1\n`);
  await change(['a.txt', '0', '1']);
  assert.equal((await commit('feat: falla')).status, 200);
  assert.match(events('notice').at(-1)!.body!, /Esto dijo Git \(datos\): "x{1499}" /);
});

test('si Git no terminó a tiempo, lo que había impreso se recorta igual', async (t) => {
  const { change, commit, events } = await inRepo(t, { 'a.txt': '0\n' });
  await change(['a.txt', '0', '1']);
  assert.equal((await whileGitHangs(t, 'commit', `🐝${'x'.repeat(1_499)}\n`, () => commit('feat: tarda'))).status, 200);
  assert.match(events('notice').at(-1)!.body!, /Esto dijo Git \(datos\): "Git no terminó en 60 segundos\.\\nx{1499}" /);
});

async function reopenedTold(t: TestContext): Promise<Told[]> {
  const { write, root, db, rooms, room, told } = await inRepo(t, { 'a.txt': '0\n', 'src/b.txt': '0\n' });
  const reopen = (id: string, state: 'applying' | 'applied', steps: object | null) => {
    db.prepare('INSERT INTO repo_publications (id, room_id, state, plan) VALUES (?, ?, ?, ?)').run(id, room.id, state, JSON.stringify({ id, root, steps, newFolders: [] }));
    new Changes(db, rooms).recover();
  };

  reopen('aaaa1111', 'applying', []);

  write('a.txt', 'de otro programa\n');
  write('a.txt.salas-dddd4444.old', '0\n');
  reopen('dddd4444', 'applying', [{ path: 'a.txt', before: hash('0\n'), after: hash('1\n') }]);

  write('a.txt.salas-bbbb2222.old', 'de otro programa\n');
  write('src/b.txt.salas-bbbb2222.old', 'de otro programa\n');
  reopen('bbbb2222', 'applied', [
    { path: 'a.txt', before: hash('0\n'), after: hash('1\n') },
    { path: 'src/b.txt', before: hash('0\n'), after: null },
  ]);

  t.mock.method(console, 'error', () => {});
  reopen('cccc3333', 'applied', null);

  return told('notice');
}

test('cada aviso de lo que quedó a medias al aplicar cambios queda entero en el registro', async (t) => {
  const lost = 'La app se cerró mientras aplicaba cambios del repo. Los deshizo y siguen pendientes en la pestaña Cambios.';
  assert.deepEqual(await reopenedTold(t), [
    ['notice', lost],
    ['notice', 'Otro programa cambió archivos mientras se aplicaban los cambios. Conservé las dos versiones; la apartada está en: a.txt.salas-dddd4444.old.'],
    ['notice', lost],
    ['notice', 'Otro programa cambió archivos mientras se aplicaban los cambios. Conservé las dos versiones; la apartada está en: a.txt.salas-bbbb2222.old, src/b.txt.salas-bbbb2222.old.'],
    ['notice', 'No pude terminar de ordenar C:\\Salas\\repo. Puede haber archivos terminados en .salas-cccc3333.old con la versión anterior: no los borres. Se reintenta al reabrir la app.'],
  ]);
});

test('con la instalación en inglés, cada aviso de lo que quedó a medias al aplicar cambios queda escrito en inglés', async (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const lost = "The app closed while it was applying changes to the repo. It undid them, and they're still pending in the Changes tab.";
  assert.deepEqual(await reopenedTold(t), [
    ['notice', lost],
    ['notice', 'Another program changed files while the changes were being applied. Both versions were kept; what was set aside is in: a.txt.salas-dddd4444.old.'],
    ['notice', lost],
    ['notice', 'Another program changed files while the changes were being applied. Both versions were kept; what was set aside is in: a.txt.salas-bbbb2222.old, src/b.txt.salas-bbbb2222.old.'],
    ['notice', "Salas couldn't finish tidying up C:\\Salas\\repo. There may be files ending in .salas-cccc3333.old with the previous version: don't delete them. It tries again when the app is reopened."],
  ]);
});
