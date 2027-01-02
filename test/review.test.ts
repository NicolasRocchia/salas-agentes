import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffLines } from '../src/shared/diff.ts';
import { setLanguage } from '../src/shared/texts/index.ts';
import type { PendingChange, PendingChanges } from '../src/shared/types.ts';
import {
  afterDiscarding, appliesDirectly, countLines, describeChange, describeClosing, describeEffect, describeNews, describeRemoved, findPaths, groupFiles, laterProposal, newsBetween,
  showFile, splitPath, startReview, updateReview, whatStops, whyLook,
} from '../src/web/review.ts';

const file = (path: string, over: Partial<PendingChange> = {}): PendingChange => ({
  path, kind: 'modified', before: 'a', after: 'b', authors: ['Codi'], reason: 'Lo corrige', sensitive: false, conflict: null, committed: null, ...over,
});
const view = (files: PendingChange[], token = files.map(({ path, after }) => path + after).join(), head = 'h1'): PendingChanges => ({ token, head, files });
const many = (total: number) => Array.from({ length: total }, (_, index) => file(`src/${index}.ts`));
const sensitive = file('package.json', { sensitive: true });
const deleted = file('viejo.ts', { kind: 'deleted' });
const otherDeleted = file('mas-viejo.ts', { kind: 'deleted' });
const changed = () => ({ message: 'cambió en tu carpeta', code: 'conflict_changed' });
const readOnly = () => ({ message: 'es de solo lectura', code: 'conflict_read_only' });
const conflict = file('choque.ts', { conflict: changed() });
const mine = file('mio.ts', { committed: 'antes' });
const groups = (reviewed: ReturnType<typeof startReview>) => groupFiles(reviewed).map(({ key, files }) => [key, files.map(({ path }) => path)]);
const room = (turn: string | null = null) =>
  ({ turn: turn && { id: 't', agentId: turn, startedAt: '' }, participants: [{ id: 'codi', name: 'Codi' }] }) as Parameters<typeof whatStops>[0];

test('el botón que cierra la revisión avisa si el pedido que la abrió fue reemplazado', () => {
  assert.equal(describeClosing('uno', { id: 'uno', state: 'pending' }), 'Volver al permiso');
  assert.equal(describeClosing('uno', { id: 'dos', state: 'pending' }), 'Ver el nuevo permiso');
  assert.equal(describeClosing('uno', { id: 'uno', state: 'rejected' }), 'Cerrar');
  assert.equal(describeClosing('uno', null), 'Cerrar');
  assert.equal(describeClosing(null, { id: 'uno', state: 'pending' }), 'Cerrar');
});

test('empieza por el primero que hay que mirar bien', () => {
  assert.equal(startReview(view(many(3))).current, 'src/0.ts');
  const lot = view([...many(4), mine, sensitive, deleted, conflict]);
  assert.equal(startReview(lot).current, 'choque.ts');
  assert.deepEqual(groups(startReview(lot)), [
    ['look', ['choque.ts', 'viejo.ts', 'package.json', 'mio.ts']],
    ['rest', ['src/0.ts', 'src/1.ts', 'src/2.ts', 'src/3.ts']],
  ]);
});

test('cada archivo dice por qué mirarlo, de lo más grave a lo menos', () => {
  assert.deepEqual(whyLook(file('a.ts')), []);
  const every = file('.github/x.yml', { sensitive: true, conflict: changed(), kind: 'deleted', committed: '' });
  assert.deepEqual(whyLook(every), ['Conflicto', 'Borra el archivo', 'Lo usan otras herramientas', 'Ya tenía cambios tuyos']);
  assert.deepEqual(whyLook({ ...every, conflict: null, sensitive: false }), ['Borra el archivo', 'Ya tenía cambios tuyos']);
});

test('al ver los nuevos, lo que cambió va arriba y es lo que queda a la vista', () => {
  const seen = showFile(startReview(view([...many(5), deleted])), 'src/3.ts');
  const now = view([...many(5).slice(1, 4), file('src/4.ts', { after: 'c' }), deleted, file('nuevo.ts', { kind: 'created' })]);
  assert.deepEqual(newsBetween(seen.view, now), { changed: ['src/4.ts'], added: ['nuevo.ts'], removed: ['src/0.ts'] });
  const next = updateReview(seen, now);
  assert.equal(next.current, 'src/4.ts');
  assert.deepEqual(groups(next)[0], ['fresh', ['src/4.ts', 'nuevo.ts']]);
  assert.equal(describeNews(next.news), '1 cambió, 1 se sumó, 1 ya no está');
  assert.equal(updateReview(next, { ...now }), next, 'sin novedades no se pierden las marcas');
});

test('si solo se fueron otros archivos, sigue a la vista el mismo', () => {
  const seen = showFile(startReview(view(many(4))), 'src/2.ts');
  assert.equal(updateReview(seen, view(many(4).slice(1))).current, 'src/2.ts');
  assert.equal(updateReview(seen, view(many(2))).current, 'src/0.ts');
});

test('solo un cambio chico, que se ve entero y no pide mirarlo bien, se aplica sin abrir la revisión', () => {
  const lines = (total: number) => file('a.ts', { before: '', after: 'x\n'.repeat(total) });
  const one = (each: PendingChange) => appliesDirectly(view([each]), null);
  assert.deepEqual([one(lines(20)), one(lines(21))], [true, false]);
  assert.deepEqual([one(file('a.ts', { before: '', after: 'x'.repeat(4_000) })), one(file('a.ts', { before: '', after: 'x'.repeat(4_001) }))], [true, false]);
  assert.deepEqual([sensitive, deleted, conflict, mine, file('igual.ts', { after: 'a' })].map(one), Array(5).fill(false));
  assert.equal(appliesDirectly(view(many(2)), null), false);
  assert.equal(appliesDirectly(view([lines(1)]), { state: 'preparing', by: 'Codi', note: null, at: '' } as never), false);
});

test('de los que ya no están nombra tres y dice cuántos faltan', () => {
  assert.equal(describeRemoved(['a.ts']), 'Ya no está: a.ts.');
  assert.equal(describeRemoved(['a.ts', 'b.ts']), 'Ya no están: a.ts y b.ts.');
  assert.equal(describeRemoved(['a.ts', 'index.ts']), 'Ya no están: a.ts e index.ts.');
  assert.equal(describeRemoved(['a.ts', 'b.ts', 'c.ts']), 'Ya no están: a.ts, b.ts y c.ts.');
  assert.equal(describeRemoved(['a.ts', 'b.ts', 'c.ts', 'd.ts']), 'Ya no están: a.ts, b.ts, c.ts y 1 más.');
  assert.equal(describeRemoved(['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts']), 'Ya no están: a.ts, b.ts, c.ts y 2 más.');
});

test('avisa de una propuesta de commit que llegó después de lo que escribió la persona', () => {
  const proposal = (message: string) => ({ by: 'Codi', message });
  const draft = { text: 'fix: lo mío', over: 'fix: primera' };
  assert.equal(laterProposal(null, proposal('fix: primera')), null);
  assert.equal(laterProposal(draft, null), null);
  assert.equal(laterProposal(draft, proposal('fix: primera')), null, 'ya la había visto');
  assert.equal(laterProposal(draft, proposal('fix: lo mío')), null, 'dice lo mismo');
  assert.deepEqual(laterProposal(draft, proposal('fix: segunda')), proposal('fix: segunda'));
});

test('lo que descarta la persona no figura como novedad', () => {
  const seen = updateReview(startReview(view(many(5))), view([file('src/0.ts', { after: 'c' }), ...many(5).slice(1)]));
  const now = view(many(5).slice(1));
  const next = afterDiscarding(seen, 'src/0.ts', now);
  assert.deepEqual([next.current, next.news], ['src/1.ts', { changed: [], added: [], removed: [] }]);
  assert.equal(whatStops(room(), next.view, now), null);
});

test('al descartar un archivo, lo demás que haya cambiado sigue sin verse', () => {
  const seen = startReview(view(many(4)));
  const rest = many(4).slice(1);
  const stopAfter = (now: PendingChanges) => whatStops(room(), afterDiscarding(seen, 'src/0.ts', now).view, now);
  const news = (changed: string[]) => ({ kind: 'news', news: { changed, added: [], removed: [] } });
  assert.deepEqual(stopAfter(view(rest, 'nuevo', 'h2')), news([]), 'se movió la rama');
  assert.deepEqual(stopAfter(view([{ ...rest[0]!, conflict: changed() }, ...rest.slice(1)])), news(['src/1.ts']));
  assert.deepEqual(stopAfter(view([{ ...rest[0]!, after: 'c' }, ...rest.slice(1)])), news(['src/1.ts']));
});

test('al descartar el que está a la vista sigue el que queda en su lugar, y al descartar otro no cambia', () => {
  const seen = showFile(startReview(view(many(3))), 'src/2.ts');
  assert.equal(afterDiscarding(seen, 'src/2.ts', view(many(2))).current, 'src/1.ts');
  assert.equal(afterDiscarding(seen, 'src/0.ts', view(many(3).slice(1))).current, 'src/2.ts');
});

test('lo que frena aplicar se dice de a uno, en orden', () => {
  const lot = view([file('a.ts'), conflict]);
  const newer = view([file('a.ts', { after: 'c' }), conflict]);
  assert.deepEqual(whatStops(room('codi'), lot, newer), { kind: 'turn', name: 'Codi' });
  assert.deepEqual(whatStops(room('ya-no-esta'), lot, newer), { kind: 'turn', name: null });
  assert.deepEqual(whatStops(room(), lot, newer), { kind: 'news', news: { changed: ['a.ts'], added: [], removed: [] } });
  assert.deepEqual(whatStops(room(), lot, lot), { kind: 'conflict', paths: ['choque.ts'] });
  assert.equal(whatStops(room(), view(many(2)), view(many(2))), null);
  const solved = view([file('a.ts'), { ...conflict, conflict: null }], lot.token);
  assert.deepEqual(whatStops(room(), lot, solved), { kind: 'news', news: { changed: ['choque.ts'], added: [], removed: [] } }, 'el token no cuenta los conflictos');
  assert.deepEqual(whatStops(room(), lot, { ...lot, head: 'h2' }), { kind: 'news', news: { changed: [], added: [], removed: [] } });
});

test('un conflicto que se vuelve a leer igual no cuenta como novedad; uno que cambia, sí', () => {
  const lot = view([file('a.ts'), conflict, file('z.ts')]);
  const again = (over: PendingChange['conflict']) => view([file('a.ts'), { ...conflict, conflict: over }, file('z.ts')], lot.token);
  const stopped = { kind: 'conflict', paths: ['choque.ts'] };
  const news = { kind: 'news', news: { changed: ['choque.ts'], added: [], removed: [] } };

  const seen = showFile(startReview(lot), 'a.ts');
  assert.equal(updateReview(seen, again(changed())), seen, 'la misma lectura en otro objeto no toca lo abierto ni las novedades');
  const fixed = again(readOnly());
  assert.deepEqual(updateReview(seen, fixed), { view: fixed, current: 'choque.ts', news: news.news }, 'con el mismo token, el conflicto que cambió llega a la revisión');
  assert.deepEqual(whatStops(room(), lot, again(changed())), stopped);
  assert.deepEqual(whatStops(room(), lot, again(readOnly())), news, 'cambió el motivo');
  assert.deepEqual(whatStops(room(), lot, again(null)), news, 'se resolvió');
  assert.deepEqual(whatStops(room(), again(null), lot), news, 'apareció');
  assert.deepEqual(whatStops(room(), lot, again({ message: 'cambió en tu carpeta' })), stopped, 'sin código vale lo que dice');
  assert.deepEqual(whatStops(room(), lot, again({ message: 'otra cosa', code: 'conflict_changed' })), news);

  const rest = (over: PendingChange['conflict']) => view([file('a.ts'), { ...conflict, conflict: over }]);
  const after = (now: PendingChanges) => whatStops(room(), afterDiscarding(startReview(lot), 'z.ts', now).view, now);
  assert.deepEqual(after(rest(changed())), stopped, 'después de descartar otro archivo sigue siendo el mismo conflicto');
  assert.deepEqual(after(rest(readOnly())), news);
});

test('dice qué le hace a la carpeta', () => {
  assert.equal(describeEffect([file('a.ts')]), 'Escribe 1 archivo en tu carpeta');
  assert.equal(describeEffect(many(2)), 'Escribe 2 archivos en tu carpeta');
  assert.equal(describeEffect([...many(2), deleted]), 'Escribe 2 archivos y borra 1 en tu carpeta');
  assert.equal(describeEffect([file('a.ts'), deleted, otherDeleted]), 'Escribe 1 archivo y borra 2 en tu carpeta');
  assert.equal(describeEffect([deleted]), 'Borra 1 archivo de tu carpeta');
  assert.equal(describeEffect([deleted, otherDeleted]), 'Borra 2 archivos de tu carpeta');
});

test('de las novedades cuenta solo lo que hubo, en orden: lo que cambió, lo que se sumó y lo que ya no está', () => {
  assert.equal(describeNews({ changed: ['a'], added: ['b'], removed: ['c'] }), '1 cambió, 1 se sumó, 1 ya no está');
  assert.equal(describeNews({ changed: ['a', 'b'], added: ['c', 'd'], removed: ['e', 'f'] }), '2 cambiaron, 2 se sumaron, 2 ya no están');
  assert.equal(describeNews({ changed: [], added: ['c'], removed: [] }), '1 se sumó');
  assert.equal(describeNews({ changed: ['a'], added: [], removed: ['e', 'f'] }), '1 cambió, 2 ya no están');
  assert.equal(describeNews({ changed: [], added: [], removed: [] }), '');
});

test('cada archivo dice quién lo cambió, por qué y cuánto', () => {
  assert.equal(describeChange(file('a.ts', { authors: ['Ana', 'Beto'] })), 'Modificado por Ana y Beto. Lo corrige');
  assert.equal(describeChange(file('a.ts', { authors: ['Ana', 'Inés'] })), 'Modificado por Ana e Inés. Lo corrige');
  assert.equal(describeChange(file('a.ts', { kind: 'created' })), 'Nuevo, de Codi. Lo corrige');
  assert.equal(describeChange(file('a.ts', { kind: 'deleted', authors: ['Ana', 'Beto', 'Caro'] })), 'Borrado por Ana, Beto y Caro. Lo corrige');
  assert.deepEqual(countLines(diffLines('a\nb\nc\n', 'a\nx\ny\nc\n')), { added: 2, removed: 1 });
  assert.deepEqual(splitPath('src/web/App.tsx'), { folder: 'src/web/', name: 'App.tsx' });
  assert.deepEqual(splitPath('README.md'), { folder: '', name: 'README.md' });
});

test('buscar un archivo mira toda la ruta, sin distinguir mayúsculas ni acentos, y conserva el orden', () => {
  const paths = ['src/web/App.tsx', 'docs/Sección.md', 'README.md'];
  assert.deepEqual(findPaths(paths, ' app '), ['src/web/App.tsx']);
  assert.deepEqual(findPaths(paths, 'web/'), ['src/web/App.tsx']);
  assert.deepEqual(findPaths(paths, 'SECCION'), ['docs/Sección.md']);
  assert.deepEqual(findPaths(paths, '.md'), ['docs/Sección.md', 'README.md']);
  assert.deepEqual([findPaths(paths, 'nada'), findPaths(paths, '  ')], [[], []]);
});

test('lo que dice la revisión sigue al idioma de la pantalla, y lo que escribió un agente queda como llegó', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');

  assert.equal(describeClosing('uno', { id: 'uno', state: 'pending' }), 'Back to the command');
  assert.equal(describeClosing('uno', { id: 'dos', state: 'pending' }), 'See the new command');
  assert.equal(describeClosing('uno', null), 'Close');

  const every = file('.github/x.yml', { sensitive: true, conflict: changed(), kind: 'deleted', committed: '' });
  assert.deepEqual(whyLook(every), ['Conflict', 'Deletes the file', 'Used by other tools', 'Has your uncommitted changes']);

  assert.equal(describeNews({ changed: ['a'], added: ['b'], removed: ['c'] }), '1 changed, 1 added, 1 no longer pending');
  assert.equal(describeNews({ changed: ['a', 'b'], added: ['c', 'd'], removed: ['e', 'f'] }), '2 changed, 2 added, 2 no longer pending');
  assert.equal(describeNews({ changed: [], added: [], removed: [] }), '');
  assert.equal(describeEffect([file('a.ts')]), 'Writes 1 file to your folder');
  assert.equal(describeEffect(many(2)), 'Writes 2 files to your folder');
  assert.equal(describeEffect([...many(2), deleted]), 'Writes 2 files to your folder and deletes 1');
  assert.equal(describeEffect([file('a.ts'), deleted, otherDeleted]), 'Writes 1 file to your folder and deletes 2');
  assert.equal(describeEffect([deleted]), 'Deletes 1 file from your folder');
  assert.equal(describeEffect([deleted, otherDeleted]), 'Deletes 2 files from your folder');

  assert.equal(describeRemoved(['a.ts']), 'No longer pending: a.ts.');
  assert.equal(describeRemoved(['a.ts', 'index.ts']), 'No longer pending: a.ts and index.ts.');
  assert.equal(describeRemoved(['a.ts', 'b.ts', 'c.ts']), 'No longer pending: a.ts, b.ts, and c.ts.');
  assert.equal(describeRemoved(['a.ts', 'b.ts', 'c.ts', 'd.ts']), 'No longer pending: a.ts, b.ts, c.ts, and 1 more.');
  assert.equal(describeRemoved(['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts']), 'No longer pending: a.ts, b.ts, c.ts, and 2 more.');

  const reason = 'Usa {count} y {authors}.\nSegunda línea: ¿sigue?';
  assert.equal(describeChange(file('a.ts', { kind: 'created', authors: ['Ana'], reason })), `Created by Ana. ${reason}`);
  assert.equal(describeChange(file('a.ts', { authors: ['Ana', 'Beto'], reason })), `Modified by Ana and Beto. ${reason}`);
  assert.equal(describeChange(file('a.ts', { kind: 'deleted', authors: ['Ana', 'Beto', 'Caro'], reason })), `Deleted by Ana, Beto, and Caro. ${reason}`);

  setLanguage('es');
  assert.equal(describeChange(file('a.ts', { authors: ['Ana', 'Beto'], reason })), `Modificado por Ana y Beto. ${reason}`);
  assert.deepEqual(whyLook(every), ['Conflicto', 'Borra el archivo', 'Lo usan otras herramientas', 'Ya tenía cambios tuyos']);
});
