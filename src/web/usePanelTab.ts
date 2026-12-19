import { useEffect, useRef, useState } from 'react';
import { enterRoom, openPending, pickTab, somethingArrived, type PanelTab } from './panelTab.ts';

function isPanelInUse(): boolean {
  const panel = document.getElementById('room-panel');
  return (
    panel !== null &&
    (panel.contains(document.activeElement) || panel.matches(':hover') || panel.querySelector('dialog[open]') !== null)
  );
}

export function usePanelTab(roomId: string | undefined, pending: string[]) {
  const [view, setView] = useState(() => enterRoom(false));
  const [shownId, setShownId] = useState<string>();
  if (shownId !== roomId) {
    setShownId(roomId);
    setView(enterRoom(pending.length > 0));
  }

  const seenRef = useRef(pending);
  useEffect(() => {
    const arrived = somethingArrived(seenRef.current, pending);
    seenRef.current = pending;
    if (arrived && !isPanelInUse()) setView(openPending);
  }, [pending.join()]);

  return { tab: view.tab, pick: (tab: PanelTab) => setView(pickTab(tab)) };
}
