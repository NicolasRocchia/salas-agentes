import { useEffect, useState } from 'react';
import { useMedia } from './useSide.ts';

export const SHEETS = ['document', 'changes', 'settings', 'agents'] as const;
export type SheetName = (typeof SHEETS)[number];

const STORED = 'hoja';
const readStored = (): SheetName | null => SHEETS.find((name) => name === localStorage.getItem(STORED)) ?? null;

export interface Sheet {
  docked: boolean;
  // La última que se abrió sigue montada al cerrarla: así no se pierde lo que tenía a medias.
  name: SheetName | null;
  open: boolean;
  className: string;
  show: (name: SheetName) => void;
  close: () => void;
}

export function useSheet(dockedFrom: number): Sheet {
  const docked = useMedia(`(min-width: ${dockedFrom}px)`);
  const [pinnedName, setPinnedName] = useState(readStored);
  const [pinned, setPinned] = useState(pinnedName !== null);
  const [drawerName, setDrawerName] = useState(pinnedName);
  const [drawer, setDrawer] = useState(false);
  const name = docked ? (pinnedName ?? drawerName) : drawerName;
  useEffect(() => {
    setDrawer(false);
    if (docked && pinnedName) setDrawerName(pinnedName);
  }, [docked, pinnedName]);

  const open = name !== null && (docked ? pinned : drawer);
  const setOpen = (next: boolean) => (docked ? setPinned(next) : setDrawer(next));
  return {
    docked,
    name,
    open,
    className: !open ? ' side-closed' : docked ? '' : ' side-drawer',
    show: (next) => {
      if (docked) setPinnedName(next);
      else setDrawerName(next);
      setOpen(true);
      if (docked) localStorage.setItem(STORED, next);
    },
    close: () => {
      setOpen(false);
      if (docked) localStorage.removeItem(STORED);
    },
  };
}
