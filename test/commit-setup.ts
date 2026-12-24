import childProcess, { execFileSync, type SpawnSyncOptions } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import type { PendingChanges } from '../src/shared/types.ts';
import { tempDir } from './helpers.ts';
import { setUp as setUpRoom, type FakeTurn, type Json } from './moderator-setup.ts';

const CONFIG = ['-c', 'user.name=Persona', '-c', 'user.email=persona@example.com', '-c', 'commit.gpgsign=false'];

export async function whileGitHangs<T>(t: TestContext, command: string | string[], printed: string, work: () => Promise<T>): Promise<T> {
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
    [command].flat().every((word) => args.includes(word)) ? cut : spawn(file, args, options),
  );
  syncBuiltinESMExports();
  try {
    return await work();
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
}

export async function setUp(t: TestContext, files: Record<string, string>) {
  const started = await setUpRoom(t);
  const { app, host, origin, room, adapter, moderator, rooms, say, ended, events } = started;
  const root = join(realpathSync.native(tempDir(t)), 'repo');
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
    // Fuera de Windows, Git ignora los hooks que no se pueden ejecutar.
    if (path.includes('hooks/')) chmodSync(join(root, path), 0o755);
  };
  const git = (...args: string[]) => execFileSync('git', [...CONFIG, '-C', root, ...args], { encoding: 'utf8' }).trim();
  mkdirSync(root);
  for (const [path, content] of Object.entries(files)) write(path, content);
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  for (const setting of ['user.name=Persona', 'user.email=persona@example.com', 'commit.gpgsign=false', 'core.autocrlf=false']) {
    git('config', ...setting.split('='));
  }
  git('config', 'core.hooksPath', join(root, '.git', 'hooks'));
  git('add', '-A');
  git('commit', '-q', '-m', 'inicial');
  const ana = started.addAgent('Ana');
  moderator.setRepo(room.id, root);
  moderator.setEditor(room.id, ana);

  const inTurn = async (work: (turn: FakeTurn) => Promise<unknown>) => {
    let failure: unknown;
    adapter.scripts.push(async (turn) => {
      await work(turn).catch((error) => (failure = error));
      await turn.say('listo');
    });
    const before = events('turn_end').length;
    say('@Ana dale');
    await ended(before + 1);
    if (failure) throw failure;
  };
  const edit = async (turn: FakeTurn, path: string, old_text: string, new_text: string) => {
    const { revision } = await turn.call('repo_read', { path });
    return turn.call('repo_edit', { path, revision, old_text, new_text, reason: 'prueba' });
  };
  const create = (turn: FakeTurn, path: string, content = 'x\n') =>
    turn.call('repo_create', { path, content, reason: 'prueba' });
  const remove = async (turn: FakeTurn, path: string) =>
    turn.call('repo_delete', { path, revision: (await turn.call('repo_read', { path })).revision, reason: 'prueba' });
  const request = async (method: 'GET' | 'POST', path: string, payload?: object) => {
    const url = `/api/rooms/${room.id}/${path}`;
    const response = await app.inject({ method, url, headers: { host, origin }, ...(payload && { payload }) });
    return { status: response.statusCode, body: response.json() as Json };
  };
  const view = async () => (await request('GET', 'changes')).body as PendingChanges;
  const commit = async (message: string, seen?: PendingChanges) => {
    const { token, head } = seen ?? (await view());
    return request('POST', 'changes/commit', { token, head, message });
  };
  const onDisk = (path: string) => readFileSync(join(root, path), 'utf8');
  const committed = () => git('show', '--name-status', '--format=%an|%B', 'HEAD').split('\n').filter(Boolean);
  const proposal = () => rooms.find(room.id).proposal;
  return { ...started, root, write, git, inTurn, edit, create, remove, request, view, commit, onDisk, committed, proposal };
}
