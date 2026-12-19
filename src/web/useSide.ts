import { useEffect, useState, useSyncExternalStore } from 'react';

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const media = matchMedia(query);
      media.addEventListener('change', notify);
      window.addEventListener('resize', notify);
      return () => {
        media.removeEventListener('change', notify);
        window.removeEventListener('resize', notify);
      };
    },
    () => matchMedia(query).matches,
  );
}

export interface Side {
  docked: boolean;
  open: boolean;
  className: string;
  setOpen: (open: boolean) => void;
}

export function useSide(key: string, dockedFrom: number): Side {
  const docked = useMedia(`(min-width: ${dockedFrom}px)`);
  const [hidden, setHidden] = useState(() => localStorage.getItem(key) === '1');
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [docked]);

  const open = docked ? !hidden : drawer;
  const setOpen = (next: boolean) => {
    if (!docked) return setDrawer(next);
    setHidden(!next);
    localStorage.setItem(key, next ? '0' : '1');
  };
  return { docked, open, className: !open ? ' side-closed' : docked ? '' : ' side-drawer', setOpen };
}
