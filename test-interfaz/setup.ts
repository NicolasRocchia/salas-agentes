import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createApp } from '../src/server/app.ts';
import { Door } from '../src/server/door.ts';
import { Invitations } from '../src/server/invitations.ts';
import { Metasalas } from '../src/server/metasalas.ts';
import { Moderator } from '../src/server/moderator.ts';
import { projectRoot } from '../src/server/paths.ts';
import type { RepoAccess } from '../src/server/rooms.ts';
import { freePort, onEnd, openRooms, tempDir } from '../test/helpers.ts';
import { FakeAdapter } from '../test/moderator-setup.ts';

const webDir = join(projectRoot, 'dist/web');
// node:test no corta solo: una espera que no se cumple tiene que fallar y decir qué faltó.
const STEP_MS = 10_000;
// Lo que un clic tiene que esperar después de que cambia lo que lo rodea, con margen.
export const SETTLED_MS = 700;

export const WIDE = { width: 1700, height: 850 };
// Los laterales dejan de estar fijos y se abren encima de la charla.
export const NARROW = { width: 780, height: 800 };
// Al buscar en la charla, el campo de mensaje se pliega.
export const LOW = { width: 1280, height: 600 };
// La más chica que deja la ventana de la app.
export const SMALL = { width: 480, height: 480 };

let shared: Promise<Browser> | null = null;

// En Windows, el Edge que ya trae el sistema: no se baja ningún navegador.
function openBrowser(): Promise<Browser> {
  const executablePath = process.env.SALAS_NAVEGADOR;
  shared ??= chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' });
  return shared;
}

export async function closeBrowser(): Promise<void> {
  await (await shared)?.close();
  shared = null;
}

export async function openSalas(t: TestContext) {
  if (!existsSync(join(webDir, 'index.html'))) throw new Error('Falta compilar la interfaz: corré npm run build.');
  const dir = tempDir(t);
  const { db, agents, rooms, documents, changes, runs } = openRooms(dir);
  onEnd(t, () => db.close());
  const port = await freePort();
  const host = `127.0.0.1:${port}`;
  const adapter = new FakeAdapter();
  const moderator = new Moderator({ rooms, documents, changes, runs, adapters: [adapter], mcpUrl: `http://${host}/mcp` });
  const metasalas: Metasalas = new Metasalas({
    db,
    agents,
    rooms,
    outlet: new Door({
      remote: { agents, rooms, documents, changes, runs, invitations: new Invitations() },
      tunnel: (publicPort) => ({ state: { url: `http://127.0.0.1:${publicPort}`, problem: null }, start() {}, stop() {} }),
      isVoice: (agentId) => metasalas.isVoice(agentId),
    }),
  });
  const app = await createApp({ agents, rooms, documents, changes, runs, moderator, metasalas, allowedHosts: [host], webDir });
  onEnd(t, () => app.close());
  onEnd(t, () => metasalas.close());
  await app.listen({ host: '127.0.0.1', port });
  moderator.start();
  metasalas.start();

  const newRoom = (name: string, agentNames: string[] = []) => {
    const room = rooms.create(name);
    // Sin esto, cada mensaje de la persona despierta a todos.
    db.prepare('UPDATE rooms SET rules = ? WHERE id = ?').run(JSON.stringify({ ...room.rules, responders: 'mentioned' }), room.id);
    const ids = agentNames.map((agentName) => {
      const id = agents.ensureManaged(agentName, adapter.id, 'haiku');
      rooms.join(room.id, id);
      return id;
    });
    return { id: room.id, ids };
  };
  const open = async (roomId: string, viewport = WIDE, prepare?: (page: Page) => Promise<void>): Promise<Page> => {
    const context = await (await openBrowser()).newContext({ viewport, locale: 'es-AR', reducedMotion: 'reduce' });
    onEnd(t, () => context.close());
    const errors: Error[] = [];
    context.on('weberror', (thrown) => errors.push(thrown.error()));
    onEnd(t, () => assert.deepEqual(errors, [], 'La página tuvo errores.'));
    const page = await context.newPage();
    page.setDefaultTimeout(STEP_MS);
    await prepare?.(page);
    await page.goto(`http://${host}/#${roomId}`);
    await page.locator('#chat-messages').waitFor();
    return page;
  };
  const edited = (roomId: string, agentId: string, path: string, [before, after]: [string, string]) =>
    changes.record(
      { id: 'prueba', roomId, agentId, open: true, repoEdits: 0, repoChanged: new Set<string>() } as unknown as RepoAccess,
      { root: rooms.find(roomId).repo!, path, base: Buffer.from(before), seen: null, content: Buffer.from(after), reason: 'Prueba' },
    );
  const bodies = (roomId: string) =>
    rooms.eventsSince(roomId, 0).filter(({ type, author }) => type === 'message' && author === 'human').map(({ body }) => body);
  return { rooms, moderator, adapter, newRoom, open, edited, bodies };
}

// Reintenta hasta que se cumple: la pantalla se actualiza después del evento.
export async function eventually(check: () => unknown): Promise<void> {
  const deadline = Date.now() + STEP_MS;
  for (;;) {
    try {
      await check();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
}

export const isFocused = async (page: Page, selector: string) => (await page.locator(selector).and(page.locator(':focus')).count()) === 1;
