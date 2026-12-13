import { useLayoutEffect, useRef, type FocusEventHandler, type ReactNode } from 'react';
import type { MenuCommand } from '../../shared/menu.ts';
import type { NoticeTarget } from '../../shared/notice.ts';
import { moveRovingFocus } from '../state/rovingFocus.ts';

export const PANEL_TABS = ['gate', 'delivery', 'artifacts', 'progress'] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

export function panelTabAfterNotice(shown: PanelTab, target: NoticeTarget): PanelTab {
  return target.kind === 'gate' ? 'gate' : shown;
}

const TAB_COMMANDS: Partial<Record<MenuCommand, PanelTab>> = { 'show-gate': 'gate', 'show-delivery': 'delivery', 'show-artifacts': 'artifacts' };

export function panelTabRequestedBy(command: MenuCommand): PanelTab | null {
  return TAB_COMMANDS[command] ?? null;
}

const TAB_LABELS: Record<PanelTab, string> = { gate: 'Gate', delivery: 'Delivery', artifacts: 'Artifacts', progress: 'Progress' };

export const SIDE_PANEL_ID = 'side-panel';

export function panelTabId(tab: PanelTab): string {
  return `panel-tab-${tab}`;
}

interface SidePanelProps {
  active: PanelTab;
  onSelect: (tab: PanelTab) => void;
  busy: boolean;
  onFocus?: FocusEventHandler<HTMLElement>;
  onBlur?: FocusEventHandler<HTMLElement>;
  children: ReactNode;
}

export function SidePanel({ active, onSelect, busy, onFocus, onBlur, children }: SidePanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    panelRef.current?.scrollTo({ top: 0 });
  }, [active]);

  return (
    <aside ref={panelRef} className="gate-panel" aria-label={TAB_LABELS[active]} onFocus={onFocus} onBlur={onBlur}>
      <PanelTabs active={active} onSelect={onSelect} />
      <div className="side-panel-body" role="tabpanel" id={SIDE_PANEL_ID} aria-labelledby={panelTabId(active)} aria-busy={busy}>
        {children}
      </div>
    </aside>
  );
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
