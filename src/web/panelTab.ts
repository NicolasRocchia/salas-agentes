export type PanelTab = 'pending' | 'agents' | 'document' | 'changes';

export interface PanelView {
  tab: PanelTab;
  usual: PanelTab;
  chosen: boolean;
}

export const FIRST_VIEW: PanelView = { tab: 'agents', usual: 'agents', chosen: false };

export const enterRoom = ({ usual }: PanelView, waiting: boolean): PanelView => ({ tab: waiting ? 'pending' : usual, usual, chosen: false });

export const pickTab = ({ usual }: PanelView, tab: PanelTab): PanelView => ({
  tab,
  usual: tab === 'pending' || tab === 'changes' ? usual : tab,
  chosen: true,
});

export const somethingArrived = (before: string[], now: string[]): boolean => now.some((key) => !before.includes(key));

export const openPending = (view: PanelView): PanelView => (view.tab === 'agents' && !view.chosen ? { ...view, tab: 'pending' } : view);
