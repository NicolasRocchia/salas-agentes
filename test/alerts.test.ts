import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { roomOf, toastXml } from '../src/desktop/toast.ts';
import { AlertLevels } from '../src/server/alert-levels.ts';
import { WINDOW_HEADER } from '../src/shared/network.ts';
import { startApp, tempDir } from './helpers.ts';

test('la preferencia se guarda por sala y un archivo roto vuelve a la inicial', (t) => {
  const dir = tempDir(t);
  const path = join(dir, 'avisos.json');
  const levels = new AlertLevels(path);
  assert.equal(levels.of('una'), 'all');
  levels.set('una', 'never');
  levels.set('otra', 'needed');
  assert.deepEqual([levels.of('una'), levels.of('otra'), levels.of('tercera')], ['never', 'needed', 'all']);
  assert.deepEqual(readdirSync(dir), ['avisos.json']);
  for (const broken of ['{', 'null', '[]', '"never"', '{"una":"siempre"}', '{"una":null}']) {
    writeFileSync(path, broken);
    assert.equal(levels.of('una'), 'all', broken);
  }
  levels.set('una', 'needed');
  assert.equal(new AlertLevels(path).of('una'), 'needed');
});

test('la preferencia se lee y se cambia solo desde la ventana', async (t) => {
  const path = join(tempDir(t), 'avisos.json');
  const { origin, rooms } = await startApp(t, [], [], 'clave', undefined, new AlertLevels(path));
  const room = rooms.create('Pruebas');
  const call = (key: string | null, level?: unknown, id = room.id) =>
    fetch(`${origin}/api/rooms/${id}/alerts`, {
      method: level === undefined ? 'GET' : 'PUT',
      headers: { Origin: origin, ...(key && { [WINDOW_HEADER]: key }), ...(level !== undefined && { 'Content-Type': 'application/json' }) },
      ...(level !== undefined && { body: JSON.stringify({ level }) }),
    });
  for (const key of [null, 'otra']) {
    assert.deepEqual(await (await call(key)).json(), { level: null });
    assert.equal((await call(key, 'never')).status, 403);
  }
  const seq = rooms.find(room.id).lastMessageSeq;
  assert.deepEqual(await (await call('clave')).json(), { level: 'all' });
  assert.deepEqual(await (await call('clave', 'never')).json(), { level: 'never' });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { [room.id]: 'never' });
  assert.equal(rooms.find(room.id).lastMessageSeq, seq);
  assert.equal((await call('clave', 'siempre')).status, 400);
  assert.equal((await call('clave', 'never', 'no-existe')).status, 404);
});

test('el aviso lleva su sala y no deja pasar etiquetas ni caracteres que Windows rechaza', () => {
  const xml = toastXml({
    roomId: 'a1"&b',
    replaces: 'x',
    needsPerson: true,
    title: '</text><action content="Aceptar"/>',
    body: `Tom & 'Jerry'\u0000\u001b\ud83d \uffff 😀\nfin`,
  });
  assert.equal(
    xml,
    '<toast launch="sala=a1&quot;&amp;b"><visual><binding template="ToastGeneric"><text>&lt;/text&gt;&lt;action content=&quot;Aceptar&quot;/&gt;</text><text>Tom &amp; &apos;Jerry&apos;  😀\nfin</text></binding></visual></toast>',
  );
  assert.equal(roomOf('sala=1cdcc7da-4c52'), '1cdcc7da-4c52');
  assert.equal(roomOf(''), null);
});
