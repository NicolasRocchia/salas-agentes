import assert from 'node:assert/strict';
import fs, { existsSync, readdirSync, writeFileSync, type PathLike } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Documents } from '../src/server/documents.ts';
import { setLanguage } from '../src/shared/texts/index.ts';
import type { DocumentFile } from '../src/shared/types.ts';
import { onEnd, openRooms, tempDir } from './helpers.ts';

type Told = [type: string, body: string];

function inFolder(t: TestContext) {
  const { db, rooms } = openRooms(tempDir(t));
  onEnd(t, () => db.close());
  const room = rooms.create('Archivo');
  let during = (_target: string) => {};
  const documents = new Documents(db, rooms, { afterSetAside: (target) => during(target) });
  const { path } = documents.view(room.id);
  const dir = rooms.workdir(room.id);
  const aside = () => join(dir, readdirSync(dir).find((name) => name.endsWith('.old'))!);
  // El nombre de los archivos que quedan al lado lleva la hora y un número al azar. Solo se iguala el de un archivo que está en la carpeta.
  const told = (...kinds: string[]) =>
    rooms
      .eventsSince(room.id, 0)
      .filter(({ type }) => kinds.includes(type))
      .map(({ type, body }): Told => [
        type,
        body!.replace(/documento\.md\.salas-[a-z0-9]+-[0-9a-f]{8}\.(old|nuevo)/g, (name: string, ending: string) =>
          existsSync(join(dir, name)) ? `documento.md.salas-1a2b-3c4d5e6f.${ending}` : name,
        ),
      ]);
  return { db, rooms, room, documents, path, aside, told, whileAside: (work: (target: string) => void) => (during = work) };
}

function withLinks(t: TestContext, fails: (call: number, to: PathLike) => boolean, work: () => void): void {
  const link = fs.linkSync;
  let calls = 0;
  t.mock.method(fs, 'linkSync', (from: PathLike, to: PathLike) => {
    if (fails(++calls, to)) throw Object.assign(new Error('sin enlaces'), { code: 'EPERM' });
    link(from, to);
  });
  syncBuiltinESMExports();
  try {
    work();
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
}

function reasonsTold(t: TestContext): Told[] {
  const { room, documents, path, told } = inFolder(t);
  documents.save(room.id, 'uno\n', 0);
  documents.save(room.id, 'dos\n', 1);
  documents.restore(room.id, 1, 2);
  writeFileSync(path, 'desde otro programa\n');
  const file = documents.view(room.id).file as Extract<DocumentFile, { state: 'changed' }>;
  documents.importFile(room.id, 3, file.fingerprint);
  return told('doc_patch');
}

function fileTold(t: TestContext): Told[] {
  const saving = (prepare: (folder: ReturnType<typeof inFolder>) => void, fails?: (call: number, to: PathLike) => boolean) => {
    const folder = inFolder(t);
    folder.documents.save(folder.room.id, 'uno\n', 0);
    prepare(folder);
    withLinks(t, fails ?? (() => false), () => folder.documents.save(folder.room.id, 'dos\n', 1));
    return folder.told('notice');
  };
  const reopened = () => {
    const { db, rooms, room, documents, path, told } = inFolder(t);
    documents.save(room.id, 'uno\n', 0);
    writeFileSync(`${path}.salas-abe-12ab34cd.tmp`, 'dos\n');
    writeFileSync(`${path}.salas-abe-12ab34cd.old`, 'cero\n');
    new Documents(db, rooms).start();
    return told('notice');
  };
  return [
    ...saving(() => {}, () => true),
    ...saving(() => {}, (call) => call === 2),
    ...saving(({ whileAside }) => whileAside((target) => writeFileSync(target, 'de otro programa\n'))),
    ...saving(() => {}, (call, to) => {
      if (call === 2) writeFileSync(to, 'de otro programa\n');
      return call === 2;
    }),
    ...saving(() => {}, (call) => call >= 2),
    ...saving(({ whileAside, aside }) =>
      whileAside((target) => {
        writeFileSync(aside(), 'de otro programa\n');
        writeFileSync(target, 'y de otro más\n');
      }),
    ),
    ...saving(({ whileAside, aside }) => whileAside(() => writeFileSync(aside(), 'de otro programa\n')), (call) => call >= 2),
    ...reopened(),
  ];
}

test('el motivo de cada versión que cambió la persona queda entero en el registro', (t) => {
  assert.deepEqual(reasonsTold(t), [
    ['doc_patch', 'Edición desde la app'],
    ['doc_patch', 'Edición desde la app'],
    ['doc_patch', 'Vuelta a la versión 1'],
    ['doc_patch', 'Cambios hechos en el archivo'],
  ]);
});

test('con la instalación en inglés, el motivo de cada versión que cambió la persona queda escrito en inglés', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.deepEqual(reasonsTold(t), [
    ['doc_patch', 'Edited in the app'],
    ['doc_patch', 'Edited in the app'],
    ['doc_patch', 'Back to version 1'],
    ['doc_patch', 'Changes made in the file'],
  ]);
});

const KEPT = 'documento.md.salas-1a2b-3c4d5e6f.nuevo';
const ASIDE = 'documento.md.salas-1a2b-3c4d5e6f.old';

test('cada aviso de lo que pasó con el archivo del documento queda entero en el registro', (t) => {
  const noLink = `La carpeta de la sala no permitió crear un enlace, así que Salas no puede actualizar documento.md sin riesgo de dejarlo a medias. La versión de Salas quedó en ${KEPT}.`;
  assert.deepEqual(fileTold(t), [
    ['notice', noLink],
    ['notice', noLink],
    ['notice', `documento.md apareció de nuevo mientras Salas lo actualizaba. No se pisó: la versión de Salas quedó en ${KEPT}.`],
    ['notice', `documento.md apareció de nuevo mientras Salas lo actualizaba. No se pisó: lo que tenía quedó en ${ASIDE} y la versión de Salas en ${KEPT}.`],
    ['notice', `La carpeta de la sala no permitió crear un enlace y documento.md quedó sin publicar: ahora no está. Lo que tenía quedó en ${ASIDE} y la versión de Salas en ${KEPT}.`],
    ['notice', `documento.md cambió dos veces mientras Salas lo actualizaba. Quedaron las dos versiones: la otra está en ${ASIDE}.`],
    ['notice', `La carpeta de la sala no permitió crear un enlace y Salas no pudo devolver documento.md a su lugar sin riesgo. Lo que tenía está en ${ASIDE}.`],
    ['notice', `Salas se cerró mientras actualizaba documento.md y encontró otro archivo en su lugar. No se pisó nada: revisá ${ASIDE} y ${KEPT}.`],
  ]);
});

test('con la instalación en inglés, cada aviso de lo que pasó con el archivo del documento queda escrito en inglés', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const noLink = `The room's folder didn't allow creating a link, so Salas can't update documento.md without the risk of leaving it half-written. Salas's version was left in ${KEPT}.`;
  assert.deepEqual(fileTold(t), [
    ['notice', noLink],
    ['notice', noLink],
    ['notice', `documento.md appeared again while Salas was updating it. It wasn't overwritten: Salas's version was left in ${KEPT}.`],
    ['notice', `documento.md appeared again while Salas was updating it. It wasn't overwritten: what it had was left in ${ASIDE} and Salas's version in ${KEPT}.`],
    ['notice', `The room's folder didn't allow creating a link and documento.md was left unpublished: it isn't there now. What it had was left in ${ASIDE} and Salas's version in ${KEPT}.`],
    ['notice', `documento.md changed twice while Salas was updating it. Both versions were kept: the other one is in ${ASIDE}.`],
    ['notice', `The room's folder didn't allow creating a link and Salas couldn't safely put documento.md back in its place. What it had is in ${ASIDE}.`],
    ['notice', `Salas closed while it was updating documento.md and found another file in its place. Nothing was overwritten: check ${ASIDE} and ${KEPT}.`],
  ]);
});
