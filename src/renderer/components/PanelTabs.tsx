import type { NoticeTarget } from '../../shared/notice.ts';
import { moveRovingFocus } from '../state/rovingFocus.ts';

export const PANEL_TABS = ['gate', 'delivery'] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

export function panelTabAfterNotice(shown: PanelTab, target: NoticeTarget): PanelTab {
  return target.kind === 'gate' ? 'gate' : shown;
}

const TAB_LABELS: Record<PanelTab, string> = { gate: 'Gate', delivery: 'Delivery' };

export const SIDE_PANEL_ID = 'side-panel';

export function panelTabId(tab: PanelTab): string {
  return `panel-tab-${tab}`;
}

export function PanelTabs({ active, onSelect }: { active: PanelTab; onSelect: (tab: PanelTab) => void }) {
  return (
    <div
      className="panel-tabs"
      role="tablist"
      aria-label="Right panel"
      onKeyDown={(event) => {
        const index = moveRovingFocus(event, '[role="tab"]', 'horizontal');
        const tab = index === null ? undefined : PANEL_TABS[index];
        if (tab) onSelect(tab);
      }}
    >
      {PANEL_TABS.map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={tab === active}
          id={panelTabId(tab)}
          aria-controls={tab === active ? SIDE_PANEL_ID : undefined}
          tabIndex={tab === active ? 0 : -1}
          className={`panel-tab${tab === active ? ' active' : ''}`}
          onClick={() => onSelect(tab)}
        >
          {TAB_LABELS[tab]}
        </button>
      ))}
    </div>
  );
}
