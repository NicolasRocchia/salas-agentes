import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, Menu, Notification, shell } from 'electron';
import { AlertLevels } from '../server/alert-levels.ts';
import { INSTALLED_HELP, REPO_HELP } from '../server/db.ts';
import { projectRoot } from '../server/paths.ts';
import { isPortInUse, startServer } from '../server/server.ts';
import { stopLeftovers, Tunnel } from '../server/tunnel.ts';
import { HOST, WINDOW_HEADER } from '../shared/network.ts';
import { watchRooms, type Announcement } from './announcer.ts';
import { APP_ID, APP_NAME, ICON_PATH } from './identity.ts';
import { roomOf, toastXml } from './toast.ts';
import { readWindowState, saveWindowState } from './window-state.ts';

interface DesktopOptions {
  dataDir: string;
  port: number;
  remotePort: number;
}

type Server = Awaited<ReturnType<typeof startServer>>;

const BACKGROUND = '#101214';
const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });

export function openDesktop({ dataDir, port, remotePort }: DesktopOptions): void {
  const profileDir = join(dataDir, 'ventana');
  mkdirSync(profileDir, { recursive: true });
  app.setPath('userData', profileDir);
  app.setAppUserModelId(APP_ID);
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  let window: BrowserWindow | null = null;
  app.on('second-instance', () => window && bringToFront(window));
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    const opened = createWindow(join(profileDir, 'ventana.json'));
    window = opened;
    const windowKey = randomBytes(32).toString('base64url');
    const alertLevels = new AlertLevels(join(profileDir, 'avisos.json'));
    try {
      if (!app.isPackaged) await buildWeb();
      else if (!existsSync(join(projectRoot, 'dist/web/index.html'))) {
        throw new Error('Falta la interfaz en la instalación. Volvé a instalar Salas.');
      }
      const server = await startServer({
        dataDir,
        port,
        remotePort,
        pickFolder: () => pickFolder(opened),
        openLocalChats: process.platform === 'win32',
        windowKey,
        alertLevels,
        versionHelp: app.isPackaged ? INSTALLED_HELP : REPO_HELP,
        ...(app.isPackaged && {
          appVersion: app.getVersion(),
          tunnel: (publicPort: number) => new Tunnel({ port: publicPort, command: bundledCloudflared(), reap: () => stopLeftovers(bundledCloudflared()) }),
        }),
      });
      await connect(opened, server, `http://${HOST}:${port}`, join(profileDir, 'ventana.json'), windowKey, alertLevels);
    } catch (error) {
      console.error(error);
      dialog.showErrorBox(
        `No se pudo abrir ${APP_NAME}`,
        isPortInUse(error)
          ? 'Ya está abierta en otro lado, seguramente en una terminal con "npm start". Cerrala y volvé a intentar.'
          : String(error),
      );
      app.exit(1);
    }
  });
}

function createWindow(statePath: string): BrowserWindow {
  const { bounds, maximized } = readWindowState(statePath);
  const window = new BrowserWindow({
    ...bounds,
    minWidth: 480,
    minHeight: 480,
    title: APP_NAME,
    icon: ICON_PATH,
    backgroundColor: BACKGROUND,
    webPreferences: { spellcheck: false },
  });
  if (maximized) window.maximize();
  return window;
}

async function pickFolder(window: BrowserWindow): Promise<string | null> {
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title: 'Elegí la carpeta del repo',
    properties: ['openDirectory'],
  });
  return canceled ? null : (filePaths[0] ?? null);
}

async function buildWeb(): Promise<void> {
  const { build } = await import('vite');
  await build({
    configFile: join(projectRoot, 'vite.config.ts'),
    root: join(projectRoot, 'src/web'),
    logLevel: 'error',
  });
}

const bundledCloudflared = () => join(process.resourcesPath, 'bin', 'cloudflared.exe');

async function connect(window: BrowserWindow, server: Server, origin: string, statePath: string, windowKey: string, alertLevels: AlertLevels): Promise<void> {
  protect(window, origin);
  signRequests(window, origin, windowKey);
  addContextMenu(window);
  addZoom(window);

  let closing = false;
  const loading = window.loadURL(origin);
  const openRoom = async (roomId: string | null) => {
    // Otra navegación antes de la primera la cancela, y la app lo toma como que no pudo abrir.
    await loading;
    if (closing) return;
    bringToFront(window);
    const exists = server.rooms.list().some(({ id }) => id === roomId);
    if (exists) await window.webContents.executeJavaScript(`location.hash = ${JSON.stringify(roomId)}`);
  };
  const openClicked = (roomId: string | null) => {
    openRoom(roomId).catch((error) => console.error('No se pudo abrir la sala del aviso:', error));
  };

  const announced = new Map<string, Notification>();
  const stopWatching = watchRooms(server.rooms, (announcement) => {
    const level = alertLevels.of(announcement.roomId);
    if (window.isFocused() || level === 'never' || (level === 'needed' && !announcement.needsPerson)) return;
    announced.get(announcement.replaces)?.close();
    // Sin una referencia viva, Electron descarta el aviso y el clic no hace nada.
    announced.set(announcement.replaces, notify(announcement, () => openClicked(announcement.roomId)));
  });

  let asking = false;
  window.on('close', async (event) => {
    event.preventDefault();
    if (asking || closing) return;
    asking = true;
    closing = await confirmClose(window, server);
    asking = false;
    if (!closing) return;
    saveWindowState(statePath, window);
    window.hide();
    stopWatching();
    window.webContents.session.flushStorageData();
    try {
      await server.close();
    } finally {
      app.exit(0);
    }
  });

  await loading;
  Notification.handleActivation((activation) => openClicked(roomOf(activation.arguments)));
}

function protect(window: BrowserWindow, origin: string): void {
  const { webContents } = window;
  webContents.session.setPermissionRequestHandler((_contents, permission, decide) =>
    decide(permission === 'clipboard-sanitized-write'),
  );
  webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  webContents.on('will-navigate', (event) => {
    if (new URL(event.url).origin === origin) return;
    event.preventDefault();
    openOutside(event.url);
  });
}

// La clave viaja en un header que agrega el proceso principal: el código de la página no la ve.
// Se quita en cualquier otro destino, porque una redirección conserva los headers del pedido original.
function signRequests({ webContents }: BrowserWindow, origin: string, windowKey: string): void {
  webContents.session.webRequest.onBeforeSendHeaders(({ url, webContentsId, requestHeaders }, callback) => {
    const headers = Object.fromEntries(
      Object.entries(requestHeaders).filter(([name]) => name.toLowerCase() !== WINDOW_HEADER),
    );
    const own = webContentsId === webContents.id && new URL(url).origin === origin;
    callback({ requestHeaders: own ? { ...headers, [WINDOW_HEADER]: windowKey } : headers });
  });
}

function openOutside(url: string): void {
  if (/^https?:/i.test(url)) void shell.openExternal(url);
}

const ZOOM_STEP = 0.5;
const MIN_ZOOM = -2;
const MAX_ZOOM = 3;

function addZoom({ webContents }: BrowserWindow): void {
  webContents.on('before-input-event', (event, { type, control, alt, key }) => {
    if (type !== 'keyDown' || !control || alt) return;
    const change = key === '+' || key === '=' ? ZOOM_STEP : key === '-' ? -ZOOM_STEP : key === '0' ? 0 : null;
    if (change === null) return;
    event.preventDefault();
    const level = change === 0 ? 0 : webContents.getZoomLevel() + change;
    webContents.setZoomLevel(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, level)));
  });
}

function addContextMenu({ webContents }: BrowserWindow): void {
  webContents.on('context-menu', (_event, { isEditable, selectionText, editFlags }) => {
    if (!isEditable && !selectionText) return;
    Menu.buildFromTemplate([
      { role: 'cut', label: 'Cortar', enabled: editFlags.canCut, visible: isEditable },
      { role: 'copy', label: 'Copiar', enabled: editFlags.canCopy },
      { role: 'paste', label: 'Pegar', enabled: editFlags.canPaste, visible: isEditable },
      { role: 'selectAll', label: 'Seleccionar todo' },
    ]).popup();
  });
}

function notify(announcement: Announcement, onClick: () => void): Notification {
  const notification = new Notification({ toastXml: toastXml(announcement) });
  notification.on('click', onClick);
  notification.on('failed', (_event, error) => console.error('Windows no pudo mostrar el aviso:', error));
  notification.show();
  return notification;
}

function bringToFront(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  window.show();
  // Windows puede negarle el foco a un programa de fondo: así queda a la vista igual.
  window.setAlwaysOnTop(true);
  window.setAlwaysOnTop(false);
  window.focus();
}

async function confirmClose(window: BrowserWindow, { rooms }: Server): Promise<boolean> {
  const thinking = rooms.list().flatMap(({ turn, participants }) => {
    const agent = participants.find(({ id }) => id === turn?.agentId);
    return agent ? [agent.name] : [];
  });
  if (thinking.length === 0) return true;
  const { response } = await dialog.showMessageBox(window, {
    type: 'question',
    title: APP_NAME,
    message: `${listFormat.format(thinking)} ${thinking.length === 1 ? 'está respondiendo' : 'están respondiendo'}.`,
    detail: 'Si cerrás ahora, se corta la respuesta.',
    buttons: ['Cerrar igual', 'Seguir'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}
