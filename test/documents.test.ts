import assert from 'node:assert/strict';
import fs, {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
  type PathLike,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Documents } from '../src/server/documents.ts';
import { MAX_RESPONSE_BYTES, sizeOf } from '../src/server/response.ts';
import { texts } from '../src/shared/texts/index.ts';
import { onEnd, openRooms, refusalOf, tempDir, until } from './helpers.ts';
import { setUp as setUpRoom, type Json } from './moderator-setup.ts';

async function setUp(t: TestContext) {
  const started = await setUpRoom(t);
  const { app, host, origin, agents, rooms, room, documents } = started;
  const { token } = agents.create('Externo');
  const external = agents.idByToken(token)!;
  rooms.join(room.id, external);
  const view = () => documents.view(room.id);
  const save = (content: string) => documents.save(room.id, content, view().version);
  const revision = (section: string): string => (documents.read(room.id, section) as Json).revision;
  const patch = (section: string, content: string, seen?: string) =>
    documents.patchAsExternal(external, { roomId: room.id, section, content, revision: seen, reason: 'prueba' });
  const call = async (method: 'GET' | 'POST' | 'PUT', path = '', payload?: Json, headers: Json = { host, origin }) =>
    app.inject({ method, url: `/api/rooms/${room.id}/document${path}`, headers, ...(payload && { payload }) });
  const refused = async (...asked: Parameters<typeof call>) => {
    const reply = await call(...asked);
    return [reply.statusCode, reply.json()];
  };
  const file = () => readFileSync(view().path, 'utf8');
  return { ...started, external, view, save, revision, patch, call, refused, file };
}

function openDocuments(t: TestContext) {
  const dir = tempDir(t);
  const opened = openRooms(dir);
  const room = opened.rooms.create('Archivo');
  onEnd(t, () => opened.db.close());
  const { path } = opened.documents.view(room.id);
  return { ...opened, room, path, state: () => opened.documents.view(room.id).file.state };
}

test('un agente lee, edita y responde en el mismo turno', async (t) => {
  const { adapter, addAgent, say, ended, events, view, save, file, replies, documents, moderator } = await setUp(t);
  addAgent('Ana');
  save('# Plan\n\n## Riesgos\n\nninguno\n');
  let late: unknown[] = [];
  adapter.scripts.push(async (turn) => {
    const read = await turn.call('doc_read', { section: 'riesgos' });
    assert.equal(read.content, 'ninguno');
    const first = { section: 'Riesgos', content: 'hay uno', revision: read.revision, reason: 'Sumé un riesgo' };
    const saved = await turn.call('doc_patch', first);
    assert.equal(saved.version, 2);
    await turn.call('doc_patch', { ...first, content: 'hay dos', revision: saved.revision });
    await turn.say('listo');
    const tardy = { ...first, content: 'tarde' };
    late = [(await turn.call('doc_patch', tardy)).error, refusalOf(() => documents.patchInTurn(moderator.turnByToken(turn.request.token)!, tardy))];
  });
  say('@Ana sumá un riesgo');
  await ended(1);
  assert.deepEqual(late, [texts().errors.doc_turn_answered, [409, 'doc_turn_answered']]);
  assert.deepEqual(replies(), ['listo']);
  assert.equal(view().version, 3);
  assert.equal(file(), '# Plan\n\n## Riesgos\n\nhay dos\n');
  assert.deepEqual(view().sections.map(({ title, authorName, version }) => [title, authorName, version]), [
    [null, 'Nico', 1],
    ['Riesgos', 'Ana', 3],
  ]);
  assert.deepEqual(events('doc_patch')[1]!.document, { version: 2, section: 'Riesgos' });
  assert.match(adapter.turns[0]!.request.prompt, /documento compartido \(datos\): \{"sections":\["Riesgos"\]/);
});

test('rechaza una edición sin la marca actual y acepta si cambió otra sección', async (t) => {
  const { save, patch, revision, view, say } = await setUp(t);
  say('@Externo editá');
  save('## A\n\na\n\n## B\n\nb\n');
  const seen = revision('A');
  const changed = { statusCode: 409, code: 'section_changed' };
  assert.throws(() => patch('A', 'sin leer'), changed);
  save('## A\n\na\n\n## B\n\nb2\n');
  patch('A', 'a2', seen);
  assert.equal(view().content, '## A\n\na2\n\n## B\n\nb2\n');
  assert.throws(() => patch('A', 'a3', seen), changed);
  patch('C', 'c');
  assert.throws(() => patch('C', 'otra c'), changed);
});

test('un reintento no repite una edición deshecha ni crea versiones de más', async (t) => {
  const { documents, room, save, patch, revision, view, say } = await setUp(t);
  say('@Externo editá');
  save('## A\n\na\n');
  const seen = revision('A');
  patch('A', 'b', seen);
  assert.equal(patch('A', 'b', seen).saved, false);
  assert.equal(view().version, 2);
  documents.restore(room.id, 1, 2);
  assert.throws(() => patch('A', 'b', seen), { statusCode: 409, code: 'section_changed' });
  save('## Z\n\nz\n');
  assert.throws(() => patch('A', 'b', seen), { statusCode: 409, code: 'section_gone' });
});

test('lo editado en un turno cortado queda, se avisa y el próximo turno lo sabe', async (t) => {
  const { adapter, addAgent, say, ended, events, room, rooms, moderator, view } = await setUp(t);
  addAgent('Ana');
  adapter.scripts.push(async (turn) => {
    await turn.call('doc_patch', { section: 'Uno', content: 'a', reason: 'Primera parte' });
    await turn.aborted();
  });
  say('@Ana escribí dos secciones');
  await until(() => view().version === 1);
  moderator.cutTurn(room.id, rooms.find(room.id).turn!.id);
  await ended(1);
  assert.match(events('turn_end')[0]!.body!, /quedó guardado/);
  say('@Ana seguí');
  await ended(2);
  assert.match(adapter.turns[1]!.request.prompt, /"section":"Uno","reason":"Primera parte"/);
});

test('un turno que edita sin responder no se avisa como vacío, y tiene un máximo', async (t) => {
  const { adapter, addAgent, say, ended, events, view, documents, moderator } = await setUp(t);
  addAgent('Ana');
  let last: Json = {};
  let direct: unknown;
  adapter.scripts.push(async (turn) => {
    for (let index = 0; index <= 10; index++) {
      last = await turn.call('doc_patch', { section: `S${index}`, content: 'a', reason: 'r' });
    }
    direct = refusalOf(() => documents.patchInTurn(moderator.turnByToken(turn.request.token)!, { section: 'S11', content: 'a', reason: 'r' }));
  });
  say('@Ana editá');
  await ended(1);
  assert.equal(last.error, 'Llegaste a 10 ediciones en este turno. Respondé con send.');
  assert.deepEqual(direct, [409, 'doc_edits_full']);
  assert.equal(view().version, 10);
  assert.equal(events('turn_end')[0]!.body, null);
});

test('un externo se frena igual que al escribir, y el tope queda registrado una vez', async (t) => {
  const { rooms, room, external, patch, revision, say, setRule, status, events } = await setUp(t);
  say('@Externo editá');
  patch('A', 'v0');
  rooms.setPaused(room.id, true);
  assert.throws(() => patch('B', 'b'), /en pausa/);
  rooms.setPaused(room.id, false);
  rooms.setMuted(room.id, external, true);
  assert.throws(() => patch('B', 'b'), /en silencio/);
  rooms.setMuted(room.id, external, false);

  for (let index = 1; index < 10; index++) patch('A', `v${index}`, revision('A'));
  assert.throws(() => patch('A', 'otra', revision('A')), /10 ediciones/);
  assert.equal(rooms.find(room.id).roundMessages, 0);
  say('@Externo seguí');
  patch('A', 'otra', revision('A'));

  setRule('maxAgentMessagesPerRound', 1);
  rooms.postMessage({ roomId: room.id, author: external, body: 'uno' });
  rooms.setPaused(room.id, true);
  assert.throws(() => patch('B', 'b'), /en pausa/);
  rooms.setPaused(room.id, false);
  assert.equal(status(), 'idle');
  for (let attempt = 0; attempt < 2; attempt++) assert.throws(() => patch('B', 'b'), /tope/);
  assert.equal(status(), 'limit');
  assert.equal(events('pause').filter((event) => event.author === 'system').length, 1);
});

test('un documento largo se lee por secciones y lo que no entra no se puede editar', async (t) => {
  const { documents, room, save } = await setUp(t);
  save(`## A\n\n${'a'.repeat(45_000)}\n\n## B\n\nb\n`);
  const all = documents.read(room.id) as Json;
  assert.equal(all.content, undefined);
  assert.deepEqual(all.sections, [{ title: 'A', chars: 45_000 }, { title: 'B', chars: 1 }]);
  const long = documents.read(room.id, 'A') as Json;
  assert.deepEqual([long.truncated, long.revision], [true, undefined]);
  assert.ok(sizeOf(long) <= MAX_RESPONSE_BYTES && long.content.length > 30_000);
  assert.ok((documents.read(room.id, 'B') as Json).revision);
  assert.throws(() => documents.read(room.id, 'X'), { statusCode: 404, code: 'section_missing', values: { sections: '["A","B"]' } });
});

test('un agente no puede reemplazar una sección que Codex vería recortada, ni crear una así', async (t) => {
  const { documents, room, save, patch, revision, say } = await setUp(t);
  say('@Externo editá');
  const dense = '"ñ"\n'.repeat(5_000);
  save(`## A\n\n${dense}`);
  const long = documents.read(room.id, 'A') as Json;
  assert.ok(long.chars < 40_000);
  assert.deepEqual([long.truncated, long.revision], [true, undefined]);
  assert.ok(sizeOf(long) <= MAX_RESPONSE_BYTES);
  assert.equal((documents.read(room.id) as Json).content, undefined);
  assert.throws(() => patch('A', 'corta'), { statusCode: 409, code: 'section_changed' });
  assert.throws(() => patch('B', dense), { statusCode: 400, code: 'section_too_long' });

  patch('B', 'x'.repeat(30_000));
  const readable = documents.read(room.id, 'B') as Json;
  assert.deepEqual([readable.truncated, readable.revision], [undefined, revision('B')]);
});

test('la API guarda, compara, restaura y detecta conflictos', async (t) => {
  const { call, refused, host, view } = await setUp(t);
  assert.equal((await call('PUT', '', { content: '\uFEFF## A\r\n\r\na\r\n', baseVersion: 0 })).statusCode, 200);
  assert.equal(view().content, '## A\n\na\n');
  const moved = [409, { message: 'El documento cambió: ahora es la versión 1. No se guardó nada.', code: 'document_changed', values: { version: 1 } }];
  assert.deepEqual(await refused('PUT', '', { content: 'x', baseVersion: 0 }), moved);
  assert.deepEqual(await refused('POST', '/restore', { version: 1, baseVersion: 0 }), moved);
  const invalid = (content: string) => refused('PUT', '', { content, baseVersion: 1 });
  assert.deepEqual(await invalid('## A\n## a\n'), [400, { message: 'Hay dos secciones llamadas "a".', code: 'document_section_repeated', values: { title: 'a' } }]);
  assert.deepEqual(await invalid('```\nabierto'), [400, { message: 'Hay un bloque de código sin cerrar.', code: 'document_fence_open' }]);
  assert.deepEqual(await invalid('a\0b'), [400, { message: 'El documento no es texto.', code: 'document_not_text' }]);
  assert.deepEqual(
    await invalid('a'.repeat(100_001)),
    [400, { message: 'El documento pasa el máximo de 100.000 caracteres.', code: 'document_too_long', values: { max: '100.000' } }],
  );
  assert.equal(view().version, 1);
  assert.equal((await call('PUT', '', { content: 'x', baseVersion: 1 }, { host })).statusCode, 403);
  await call('PUT', '', { content: '## A\n\nb\n', baseVersion: 1 });
  assert.deepEqual((await call('GET', '/versions/2')).json(), { content: '## A\n\nb\n', previousContent: '## A\n\na\n' });
  const restored = (await call('POST', '/restore', { version: 1, baseVersion: 2 })).json();
  assert.deepEqual([restored.version, restored.content], [3, '## A\n\na\n']);
  const missing = [404, { message: 'Esa versión no existe.', code: 'document_version_missing' }];
  assert.deepEqual(await refused('POST', '/restore', { version: 9, baseVersion: 3 }), missing);
  assert.deepEqual(await refused('GET', '/versions/9'), missing);
  const { versions, hasMore } = (await call('GET', '/versions?before=3')).json();
  assert.deepEqual([versions.map((item: Json) => item.version), hasMore], [[2, 1], false]);
});

test('un archivo cambiado por fuera no se pisa: se trae o se descarta', async (t) => {
  const { call, refused, save, view, file } = await setUp(t);
  save('## A\n\nvieja\n');
  save('## A\n\nnueva\n');
  writeFileSync(view().path, '## A\n\nvieja\n');
  save('## A\n\notra\n');
  assert.equal(file(), '## A\n\nvieja\n');
  const changed = view().file as Json;
  assert.deepEqual([changed.state, changed.content, changed.problem], ['changed', '## A\n\nvieja\n', null]);
  assert.equal(view().version, 3);

  const fingerprint = changed.fingerprint;
  const again = [409, { message: 'El archivo volvió a cambiar. Revisá la diferencia de nuevo.', code: 'document_file_changed' }];
  assert.deepEqual(await refused('POST', '/file/import', { fingerprint: 'otra', baseVersion: 3 }), again);
  assert.deepEqual(await refused('POST', '/file/discard', { fingerprint: 'otra' }), again);
  assert.deepEqual(
    await refused('POST', '/file/import', { fingerprint, baseVersion: 2 }),
    [409, { message: 'El documento cambió: ahora es la versión 3. No se guardó nada.', code: 'document_changed', values: { version: 3 } }],
  );
  assert.equal((await call('POST', '/file/import', { fingerprint, baseVersion: 3 })).statusCode, 200);
  assert.deepEqual([view().version, view().content, view().file.state], [4, '## A\n\nvieja\n', 'synced']);

  const unusable = async (written: string | Buffer, problem: Json) => {
    writeFileSync(view().path, written);
    const invalid = view().file as Json;
    assert.deepEqual([invalid.state, invalid.content, invalid.problem], ['changed', null, problem]);
    assert.deepEqual(await refused('POST', '/file/import', { fingerprint: invalid.fingerprint, baseVersion: 4 }), [400, problem]);
    return invalid.fingerprint;
  };
  await unusable(Buffer.from([0x61, 0xe9, 0x62]), { message: 'El archivo no está guardado como UTF-8.', code: 'document_file_not_utf8' });
  await unusable('a'.repeat(2_000_001), { message: 'El archivo es demasiado grande.', code: 'document_file_too_large' });
  await unusable('a\0b', { message: 'El documento no es texto.', code: 'document_not_text' });
  await unusable('## B\n## b\n', { message: 'Hay dos secciones llamadas "b".', code: 'document_section_repeated', values: { title: 'b' } });
  await unusable('a'.repeat(100_001), { message: 'El documento pasa el máximo de 100.000 caracteres.', code: 'document_too_long', values: { max: '100.000' } });
  const last = await unusable('~~~\nabierto', { message: 'Hay un bloque de código sin cerrar.', code: 'document_fence_open' });
  assert.equal(view().version, 4);
  assert.equal((await call('POST', '/file/discard', { fingerprint: last })).statusCode, 200);
  assert.equal(file(), '## A\n\nvieja\n');
});

test('un archivo igual salvo BOM y CRLF no cuenta como cambio', (t) => {
  const { documents, room, path, state } = openDocuments(t);
  documents.save(room.id, '## A\n\na\n', 0);
  writeFileSync(path, '\uFEFF## A\r\n\r\na\r\n');
  assert.equal(state(), 'synced');
  documents.save(room.id, '## A\n\nb\n', 1);
  assert.equal(readFileSync(path, 'utf8'), '## A\n\nb\n');
});

test('al arrancar actualiza el archivo atrasado o perdido, y respeta uno ajeno', (t) => {
  const { db, rooms, documents, room, path, state } = openDocuments(t);
  documents.save(room.id, 'uno\n', 0);
  db.prepare('INSERT INTO doc_versions SELECT room_id, 2, ?, marks, section, author, reason, created_at FROM doc_versions').run('dos\n');
  assert.equal(state(), 'outdated');
  new Documents(db, rooms).start();
  assert.equal(readFileSync(path, 'utf8'), 'dos\n');
  rmSync(path);
  new Documents(db, rooms).start();
  assert.equal(readFileSync(path, 'utf8'), 'dos\n');
  writeFileSync(path, 'mío\n');
  new Documents(db, rooms).start();
  assert.equal(readFileSync(path, 'utf8'), 'mío\n');
});

test('si el archivo no se puede escribir, la versión queda y se reintenta al cerrar', (t) => {
  t.mock.method(console, 'error', () => {});
  const { rooms, documents, room, path, state } = openDocuments(t);
  documents.save(room.id, 'uno\n', 0);
  const workdir = rooms.workdir(room.id);
  rmSync(workdir, { recursive: true });
  documents.save(room.id, 'dos\n', 1);
  assert.equal(documents.view(room.id).version, 2);
  assert.equal(state(), 'outdated');
  mkdirSync(workdir);
  documents.close();
  assert.equal(readFileSync(path, 'utf8'), 'dos\n');
});

function siblings(dir: string, kind: string) {
  return readdirSync(dir)
    .filter((name) => name.endsWith(`.${kind}`))
    .map((name) => readFileSync(join(dir, name), 'utf8'));
}

const lastNotice = (rooms: ReturnType<typeof openRooms>['rooms'], roomId: string) =>
  rooms
    .eventsSince(roomId, 0)
    .filter((event) => event.type === 'notice')
    .at(-1)?.body ?? '';

test('un archivo que aparece mientras Salas lo actualiza no se pisa', (t) => {
  const { db, rooms, room, path } = openDocuments(t);
  const dir = rooms.workdir(room.id);
  let during = (_target: string) => {};
  const documents = new Documents(db, rooms, { afterSetAside: (target) => during(target) });
  documents.save(room.id, 'uno\n', 0);
  during = (target) => writeFileSync(target, 'mío\n');
  documents.save(room.id, 'dos\n', 1);
  assert.equal(readFileSync(path, 'utf8'), 'mío\n');
  assert.deepEqual(siblings(dir, 'nuevo'), ['dos\n']);
  assert.deepEqual(siblings(dir, 'old'), ['uno\n']);
  assert.deepEqual(siblings(dir, 'tmp'), []);
  assert.equal(documents.view(room.id).file.state, 'changed');
  assert.match(lastNotice(rooms, room.id), /No se pisó/);
});

test('una edición que llega al apartarlo vuelve a su lugar, y si ya hay otro quedan los dos', (t) => {
  const { db, rooms, room, path } = openDocuments(t);
  const dir = rooms.workdir(room.id);
  let known = new Set<string>();
  const aside = () => join(dir, readdirSync(dir).find((name) => name.endsWith('.old') && !known.has(name))!);
  let during = (_target: string) => {};
  const documents = new Documents(db, rooms, { afterSetAside: (target) => during(target) });
  documents.save(room.id, 'uno\n', 0);
  during = () => writeFileSync(aside(), 'mío\n');
  documents.save(room.id, 'dos\n', 1);
  assert.equal(readFileSync(path, 'utf8'), 'mío\n');
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes('.salas-')), []);
  const changed = documents.view(room.id).file as Json;
  assert.equal(changed.state, 'changed');

  during = () => {};
  documents.discardFile(room.id, changed.fingerprint);
  assert.equal(readFileSync(path, 'utf8'), 'dos\n');
  known = new Set(readdirSync(dir));
  during = (target) => {
    writeFileSync(aside(), 'otro mío\n');
    writeFileSync(target, 'también mío\n');
  };
  documents.save(room.id, 'tres\n', 2);
  assert.equal(readFileSync(path, 'utf8'), 'también mío\n');
  assert.deepEqual(siblings(dir, 'old').sort(), ['mío\n', 'otro mío\n']);
  assert.match(lastNotice(rooms, room.id), /Quedaron las dos versiones/);
});

test('al arrancar termina una actualización cortada sin borrar el apartado', (t) => {
  const { db, rooms, documents, room, path } = openDocuments(t);
  const dir = rooms.workdir(room.id);
  documents.save(room.id, 'uno\n', 0);
  db.prepare('INSERT INTO doc_versions SELECT room_id, 2, ?, marks, section, author, reason, created_at FROM doc_versions').run('dos\n');

  writeFileSync(`${path}.salas-abc-12ab.tmp`, 'dos\n');
  renameSync(path, `${path}.salas-abc-12ab.old`);
  new Documents(db, rooms).start();
  assert.equal(readFileSync(path, 'utf8'), 'dos\n');
  assert.deepEqual(siblings(dir, 'tmp'), []);
  assert.deepEqual(siblings(dir, 'old'), ['uno\n']);

  writeFileSync(`${path}.salas-abd-12ab.tmp`, 'dos\n');
  writeFileSync(`${path}.salas-abd-12ab.old`, 'uno\n');
  new Documents(db, rooms).start();
  assert.deepEqual(siblings(dir, 'tmp'), []);
  assert.deepEqual(siblings(dir, 'old'), ['uno\n', 'uno\n']);

  writeFileSync(`${path}.salas-abe-12ab.tmp`, 'tres\n');
  writeFileSync(`${path}.salas-abe-12ab.old`, 'dos\n');
  new Documents(db, rooms).start();
  assert.equal(readFileSync(path, 'utf8'), 'dos\n');
  assert.deepEqual(siblings(dir, 'nuevo'), ['tres\n']);
  assert.match(lastNotice(rooms, room.id), /No se pisó nada/);
});

test('lo que otro programa escribe tarde en el archivo apartado queda en el respaldo', (t) => {
  const { documents, rooms, room, path } = openDocuments(t);
  documents.save(room.id, 'uno\n', 0);
  const handle = openSync(path, 'r+');
  try {
    documents.save(room.id, 'dos\n', 1);
    writeSync(handle, 'UNO', 0);
  } finally {
    closeSync(handle);
  }
  assert.equal(readFileSync(path, 'utf8'), 'dos\n');
  assert.deepEqual(siblings(rooms.workdir(room.id), 'old'), ['UNO\n']);
});

test('los respaldos se borran solo cuando la persona lo pide', async (t) => {
  const { call, refused, save, view, file } = await setUp(t);
  save('uno\n');
  save('dos\n');
  save('tres\n');
  const { backups } = view();
  assert.equal(backups.length, 2);
  const remove = async (chosen: unknown) => (await call('POST', '/backups/delete', { backups: chosen })).statusCode;
  assert.equal((await call('POST', '/backups/delete', {})).statusCode, 400);
  assert.equal(await remove([]), 400);
  const { name } = backups[0]!;
  assert.deepEqual(
    await refused('POST', '/backups/delete', { backups: [{ ...backups[0]!, name: '../documento.md' }] }),
    [404, { message: 'No existe el respaldo ../documento.md.', code: 'backup_missing', values: { name: '../documento.md' } }],
  );
  assert.deepEqual(
    await refused('POST', '/backups/delete', { backups: [backups[1], { ...backups[0]!, bytes: backups[0]!.bytes + 1 }] }),
    [409, { message: `El respaldo ${name} cambió desde que lo viste. No se borró nada: revisalo de nuevo.`, code: 'backup_changed', values: { name } }],
  );
  assert.equal(view().backups.length, 2);
  assert.equal(await remove([backups[0]]), 200);
  assert.deepEqual(view().backups.map(({ name }) => name), [backups[1]!.name]);

  const seen = view().backups;
  save('cuatro\n');
  assert.equal(view().backups.length, 2);
  assert.equal(await remove(seen), 200);
  assert.equal(view().backups.length, 1);
  assert.notEqual(view().backups[0]!.name, seen[0]!.name);
  assert.equal(file(), 'cuatro\n');
  assert.ok(existsSync(view().path));
});

test('si un respaldo no se puede borrar, la persona se entera de cuál', async (t) => {
  const { refused, save, view } = await setUp(t);
  save('uno\n');
  save('dos\n');
  const dir = join(view().path, '..');
  const stuck = ['documento.md.salas-a-1.old', 'documento.md.salas-b-2.nuevo'];
  for (const name of stuck) mkdirSync(join(dir, name));
  const seen = view().backups;
  assert.equal(seen.length, 3);
  const names = seen.flatMap(({ name }) => (stuck.includes(name) ? name : [])).join(', ');
  assert.deepEqual(
    await refused('POST', '/backups/delete', { backups: seen }),
    [409, { message: `No se pudo borrar ${names}. Si otro programa lo tiene abierto, cerralo y probá de nuevo.`, code: 'backups_not_deleted', values: { names } }],
  );
  assert.deepEqual(view().backups.map(({ name }) => name).sort(), stuck);
  const [one] = view().backups;
  assert.deepEqual(
    await refused('POST', '/backups/delete', { backups: [one] }),
    [409, { message: `No se pudo borrar ${one!.name}. Si otro programa lo tiene abierto, cerralo y probá de nuevo.`, code: 'backups_not_deleted', values: { names: one!.name } }],
  );
});

test('si la carpeta no admite enlaces, no copia encima: deja la versión aparte y avisa', (t) => {
  const { documents, rooms, room, path } = openDocuments(t);
  documents.save(room.id, 'uno\n', 0);
  t.mock.method(fs, 'linkSync', () => {
    throw Object.assign(new Error('sin enlaces'), { code: 'EPERM' });
  });
  syncBuiltinESMExports();
  try {
    documents.save(room.id, 'dos\n', 1);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  const dir = rooms.workdir(room.id);
  assert.equal(readFileSync(path, 'utf8'), 'uno\n');
  assert.deepEqual(siblings(dir, 'nuevo'), ['dos\n']);
  assert.deepEqual([siblings(dir, 'old'), siblings(dir, 'tmp')], [[], []]);
  assert.match(lastNotice(rooms, room.id), /no permitió crear un enlace/);
});

function saveWithFailingLinks(t: TestContext, fails: (call: number) => boolean) {
  const opened = openDocuments(t);
  opened.documents.save(opened.room.id, 'uno\n', 0);
  const link = fs.linkSync;
  let calls = 0;
  t.mock.method(fs, 'linkSync', (from: PathLike, to: PathLike) => {
    if (fails(++calls)) throw Object.assign(new Error('sin enlaces'), { code: 'EPERM' });
    link(from, to);
  });
  syncBuiltinESMExports();
  try {
    opened.documents.save(opened.room.id, 'dos\n', 1);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  return { ...opened, dir: opened.rooms.workdir(opened.room.id) };
}

test('si falla el enlace al publicar, devuelve el archivo anterior a su lugar', (t) => {
  const { rooms, room, path, dir } = saveWithFailingLinks(t, (call) => call === 2);
  assert.equal(readFileSync(path, 'utf8'), 'uno\n');
  assert.deepEqual(siblings(dir, 'nuevo'), ['dos\n']);
  assert.deepEqual([siblings(dir, 'old'), siblings(dir, 'tmp')], [[], []]);
  assert.match(lastNotice(rooms, room.id), /no permitió crear un enlace/);
});

test('si tampoco puede devolverlo, avisa que el archivo no está y dónde quedó cada versión', (t) => {
  const { rooms, room, path, dir } = saveWithFailingLinks(t, (call) => call >= 2);
  assert.ok(!existsSync(path));
  assert.deepEqual(siblings(dir, 'old'), ['uno\n']);
  assert.deepEqual(siblings(dir, 'nuevo'), ['dos\n']);
  assert.deepEqual(siblings(dir, 'tmp'), []);
  assert.match(lastNotice(rooms, room.id), /ahora no está/);
});

test('las versiones no se pueden modificar ni borrar', (t) => {
  const { db, documents, room } = openDocuments(t);
  documents.save(room.id, 'uno\n', 0);
  assert.throws(() => db.exec(`UPDATE doc_versions SET content = 'x'`), /solo crece/);
  assert.throws(() => db.exec('DELETE FROM doc_versions'), /solo crece/);
});
