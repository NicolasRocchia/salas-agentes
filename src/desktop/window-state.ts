import { readFileSync, writeFileSync } from 'node:fs';
import { screen, type BrowserWindow, type Rectangle } from 'electron';

interface WindowState {
  bounds: Rectangle;
  maximized: boolean;
}

const DEFAULT_SIZE = { width: 1280, height: 820 };
const MIN_VISIBLE = 100;

function isVisible({ x, y, width }: Rectangle): boolean {
  return screen.getAllDisplays().some(({ workArea }) => {
    const visibleWidth = Math.min(x + width, workArea.x + workArea.width) - Math.max(x, workArea.x);
    return visibleWidth >= MIN_VISIBLE && y >= workArea.y && y < workArea.y + workArea.height - MIN_VISIBLE;
  });
}

export function readWindowState(path: string): { bounds: Partial<Rectangle>; maximized: boolean } {
  try {
    const { bounds, maximized }: WindowState = JSON.parse(readFileSync(path, 'utf8'));
    // El monitor donde estaba la ventana puede no estar más.
    return { bounds: isVisible(bounds) ? bounds : DEFAULT_SIZE, maximized: maximized === true };
  } catch {
    return { bounds: DEFAULT_SIZE, maximized: false };
  }
}

export function saveWindowState(path: string, window: BrowserWindow): void {
  const state: WindowState = { bounds: window.getNormalBounds(), maximized: window.isMaximized() };
  try {
    writeFileSync(path, JSON.stringify(state));
  } catch (error) {
    console.error('No se pudo guardar la posición de la ventana:', error);
  }
}
