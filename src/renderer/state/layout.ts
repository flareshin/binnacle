import { DRAWER_MIN_PX } from '../../shared/drawerHeight.ts';
import { PANE_LIMITS, type PaneSide, type StoredPaneWidths } from '../../shared/paneWidths.ts';

export const GATE_RAIL_BELOW_PX = 1100;
export const SIDEBAR_RAIL_BELOW_PX = 900;
export const SESSION_TAB_BAR_PX = 38;
export const SESSION_STRIP_PX = 148;
export const DRAWER_KEY_STEP_PX = 24;
export const CENTER_MIN_PX = 440;
export const RAIL_PX: Readonly<Record<PaneSide, number>> = { sidebar: 56, gate: 32 };
export const PANE_KEY_STEP_PX = 16;

export type PaneTracks = Record<PaneSide, number>;

export function fitPaneWidths(stored: StoredPaneWidths, workspaceWidth: number, resizable: Readonly<Record<PaneSide, boolean>>): PaneTracks {
  const track = (side: PaneSide) => (resizable[side] ? clampToLimits(side, stored[side] ?? PANE_LIMITS[side].default) : RAIL_PX[side]);
  const tracks = { sidebar: track('sidebar'), gate: track('gate') };
  let overflow = tracks.sidebar + tracks.gate + CENTER_MIN_PX - workspaceWidth;
  for (const side of ['gate', 'sidebar'] as const) {
    if (overflow <= 0 || !resizable[side]) continue;
    const cut = Math.min(overflow, tracks[side] - PANE_LIMITS[side].min);
    tracks[side] -= cut;
    overflow -= cut;
  }
  return tracks;
}

export function paneMaxPx(side: PaneSide, workspaceWidth: number, otherTrackPx: number): number {
  const { min, max } = PANE_LIMITS[side];
  return Math.max(min, Math.min(max, Math.floor(workspaceWidth - CENTER_MIN_PX - otherTrackPx)));
}

export function clampPaneWidth(side: PaneSide, requestedPx: number, workspaceWidth: number, otherTrackPx: number): number {
  return Math.min(paneMaxPx(side, workspaceWidth, otherTrackPx), Math.max(PANE_LIMITS[side].min, Math.round(requestedPx)));
}

function clampToLimits(side: PaneSide, px: number): number {
  const { min, max } = PANE_LIMITS[side];
  return Math.min(max, Math.max(min, Math.round(px)));
}

export type LayoutMode = 'full' | 'gate-rail' | 'compact';

export type SidebarErrorKind = 'add-project' | 'archive';

export interface SidebarErrorLine {
  kind: SidebarErrorKind;
  text: string;
}

export function railErrorLines(mode: LayoutMode, addProjectError: string | null, archiveError: string | null): SidebarErrorLine[] {
  if (mode !== 'compact') return [];
  const lines: SidebarErrorLine[] = [];
  if (addProjectError !== null) lines.push({ kind: 'add-project', text: addProjectError });
  if (archiveError !== null) lines.push({ kind: 'archive', text: archiveError });
  return lines;
}

export function layoutMode(windowWidth: number): LayoutMode {
  if (windowWidth < SIDEBAR_RAIL_BELOW_PX) return 'compact';
  if (windowWidth < GATE_RAIL_BELOW_PX) return 'gate-rail';
  return 'full';
}

export function drawerMaxPx(containerHeight: number): number {
  return Math.max(DRAWER_MIN_PX, Math.floor(containerHeight - SESSION_TAB_BAR_PX - SESSION_STRIP_PX));
}

export function clampDrawerHeight(requestedPx: number, containerHeight: number): number {
  return Math.min(drawerMaxPx(containerHeight), Math.max(DRAWER_MIN_PX, Math.round(requestedPx)));
}

export function shownDrawerHeight(draggedPx: number, tallest: boolean, containerHeight: number): number {
  return tallest ? drawerMaxPx(containerHeight) : clampDrawerHeight(draggedPx, containerHeight);
}

export function neighborId(ids: readonly string[], current: string | null, step: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const index = current === null ? -1 : ids.indexOf(current);
  if (index === -1) return ids[step === 1 ? 0 : ids.length - 1]!;
  return ids[(index + step + ids.length) % ids.length]!;
}

export type ScrollEdges = 'none' | 'start' | 'end' | 'both';

const SCROLL_EDGE_SLACK_PX = 1;

export function scrollEdges(scrollLeft: number, scrollWidth: number, clientWidth: number): ScrollEdges {
  const hiddenBefore = scrollLeft > SCROLL_EDGE_SLACK_PX;
  const hiddenAfter = scrollWidth - clientWidth - scrollLeft > SCROLL_EDGE_SLACK_PX;
  if (hiddenBefore && hiddenAfter) return 'both';
  if (hiddenBefore) return 'start';
  return hiddenAfter ? 'end' : 'none';
}
