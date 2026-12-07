import type { PaneSide, StoredPaneWidths } from '../../shared/paneWidths.ts';
import { clampPaneWidth, paneMaxPx, type PaneTracks } from './layout.ts';

export interface PaneWidthDeps {
  workspaceWidth: number;
  tracks: PaneTracks;
  update: (change: (stored: StoredPaneWidths) => StoredPaneWidths) => void;
  persist: (side: PaneSide, px: number | null) => void;
}

export interface PaneWidthActions {
  max(side: PaneSide): number;
  resize(side: PaneSide, requestedPx: number): number;
  commit(side: PaneSide, px: number): void;
  reset(side: PaneSide): void;
}

export function paneWidthActions({ workspaceWidth, tracks, update, persist }: PaneWidthDeps): PaneWidthActions {
  const otherTrack = (side: PaneSide) => (side === 'sidebar' ? tracks.gate : tracks.sidebar);
  return {
    max: (side) => paneMaxPx(side, workspaceWidth, otherTrack(side)),
    resize: (side, requestedPx) => {
      const px = clampPaneWidth(side, requestedPx, workspaceWidth, otherTrack(side));
      update((stored) => ({ ...stored, [side]: px }));
      return px;
    },
    commit: (side, px) => persist(side, px),
    reset: (side) => {
      update((stored) => ({ ...stored, [side]: null }));
      persist(side, null);
    },
  };
}
