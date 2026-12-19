export type PanelTab = 'pending' | 'document' | 'changes';

export interface PanelView {
  tab: PanelTab;
  chosen: boolean;
}

export const enterRoom = (waiting: boolean): PanelView => ({ tab: waiting ? 'pending' : 'document', chosen: false });

export const pickTab = (tab: PanelTab): PanelView => ({ tab, chosen: true });

export const somethingArrived = (before: string[], now: string[]): boolean => now.some((key) => !before.includes(key));

export const openPending = (view: PanelView): PanelView => (view.chosen ? view : { ...view, tab: 'pending' });
