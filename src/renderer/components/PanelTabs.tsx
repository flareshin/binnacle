import type { NoticeTarget } from '../../shared/notice.ts';

export const PANEL_TABS = ['gate', 'delivery'] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

export function panelTabAfterNotice(shown: PanelTab, target: NoticeTarget): PanelTab {
  return target.kind === 'gate' ? 'gate' : shown;
}

const TAB_LABELS: Record<PanelTab, string> = { gate: 'Gate', delivery: 'Delivery' };

export function PanelTabs({ active, onSelect }: { active: PanelTab; onSelect: (tab: PanelTab) => void }) {
  return (
    <div className="panel-tabs" role="tablist" aria-label="Right panel">
      {PANEL_TABS.map((tab) => (
        <button key={tab} type="button" role="tab" aria-selected={tab === active} className={`panel-tab${tab === active ? ' active' : ''}`} onClick={() => onSelect(tab)}>
          {TAB_LABELS[tab]}
        </button>
      ))}
    </div>
  );
}
