import type { MenuItemConstructorOptions, MessageBoxOptions, OpenDialogOptions } from 'electron';
import { suggestedLanguage, texts, textsOf, type InstallLanguage } from '../shared/texts/index.ts';

interface Boxes<Window = unknown> {
  showOpenDialog(window: Window, options: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
  showMessageBox(window: Window, options: MessageBoxOptions): Promise<{ response: number }>;
  showErrorBox(title: string, content: string): void;
}

interface Menus {
  buildFromTemplate(template: MenuItemConstructorOptions[]): { popup(): void };
}

interface Clicked {
  isEditable: boolean;
  selectionText: string;
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean };
}

// Sin NoInfer, TypeScript saca Window de la última firma de Electron, la que no lleva ventana.
export async function pickFolder<Window>(boxes: Pick<Boxes<NoInfer<Window>>, 'showOpenDialog'>, window: Window): Promise<string | null> {
  const { canceled, filePaths } = await boxes.showOpenDialog(window, { title: texts().desktop.pickFolder, properties: ['openDirectory'] });
  return canceled ? null : (filePaths[0] ?? null);
}

export function offerEditing(menus: Menus, { isEditable, selectionText, editFlags }: Clicked): void {
  if (!isEditable && !selectionText) return;
  const { menu } = texts().desktop;
  menus
    .buildFromTemplate([
      { role: 'cut', label: menu.cut, enabled: editFlags.canCut, visible: isEditable },
      { role: 'copy', label: menu.copy, enabled: editFlags.canCopy },
      { role: 'paste', label: menu.paste, enabled: editFlags.canPaste, visible: isEditable },
      { role: 'selectAll', label: menu.selectAll },
    ])
    .popup();
}

const ANSWERS = ['close', 'stay'] as const;

export async function confirmClose<Window>(
  boxes: Pick<Boxes<NoInfer<Window>>, 'showMessageBox'>,
  window: Window,
  appName: string,
  thinking: readonly string[],
): Promise<boolean> {
  if (thinking.length === 0) return true;
  const { closing } = texts().desktop;
  const { response } = await boxes.showMessageBox(window, {
    type: 'question',
    title: appName,
    message: closing.message({ names: thinking, count: thinking.length }),
    detail: closing.detail,
    buttons: ANSWERS.map((answer) => closing[answer]),
    defaultId: ANSWERS.indexOf('stay'),
    cancelId: ANSWERS.indexOf('stay'),
    noLink: true,
  });
  return ANSWERS[response] === 'close';
}

// Todavía no hay idioma: la pregunta sale en todos los que se ofrecen a la vez, y cada uno pone su parte.
export async function askLanguage<Window extends { isDestroyed(): boolean }>(
  boxes: Pick<Boxes<NoInfer<Window>>, 'showMessageBox'>,
  window: Window,
  appName: string,
  offered: readonly InstallLanguage[],
  preferred: readonly string[],
): Promise<InstallLanguage | null> {
  const each = offered.map((language) => textsOf(language).installation);
  const suggested = suggestedLanguage(preferred, offered);
  const { response } = await boxes.showMessageBox(window, {
    type: 'question',
    title: appName,
    message: each.map(({ title }) => title).join(' · '),
    detail: each.map(({ once }) => once).join('\n\n'),
    buttons: [...each.map(({ name }) => name), each.map(({ quit }) => quit).join(' · ')],
    defaultId: suggested ? offered.indexOf(suggested) : 0,
    cancelId: offered.length,
    noLink: true,
  });
  // Si la ventana se cerró mientras esperaba, la respuesta que llegue después no abre Salas.
  return window.isDestroyed() ? null : (offered[response] ?? null);
}

export const missingInterface = (): Error => new Error(texts().desktop.failed.missingInterface);

export function showStartFailure(boxes: Pick<Boxes, 'showErrorBox'>, appName: string, error: unknown, alreadyOpen: boolean): void {
  const { failed } = texts().desktop;
  boxes.showErrorBox(failed.title({ app: appName }), alreadyOpen ? failed.alreadyOpen : String(error));
}
