export const KEEL_CHECK_IDS = ['checkout', 'cli', 'plugin', 'link', 'node', 'jq'] as const;
export type KeelCheckId = (typeof KEEL_CHECK_IDS)[number];

export const KEEL_MISSING_CHECK_IDS: readonly KeelCheckId[] = ['cli', 'plugin', 'link'];

export interface KeelCheckView {
  id: KeelCheckId;
  label: string;
  ok: boolean;
  detail: string;
  reported?: string[];
}

export type KeelRegistryView = { kind: 'none' } | { kind: 'rows'; count: number } | { kind: 'broken'; detail: string };

export type KeelStatus = 'installed' | 'not_installed' | 'link_drift';

export type KeelUpdateResult =
  | { kind: 'current'; head: string }
  | { kind: 'available'; head: string; latest: string }
  | { kind: 'unknown'; detail: string };

export type KeelUpdateView = { kind: 'not_checked' } | { kind: 'checking' } | KeelUpdateResult;

export type KeelSetupView =
  | { state: 'checking' }
  | {
      state: 'read';
      checks: KeelCheckView[];
      checkedAt: string;
      missing: boolean;
      status: KeelStatus;
      registry: KeelRegistryView;
      update: KeelUpdateView;
      firstRun: boolean;
      dismissed: boolean;
      installAvailable: boolean;
      updateScriptAvailable: boolean;
    };

export function keelSheetOpensUnasked(view: KeelSetupView | null): boolean {
  if (view?.state !== 'read' || view.dismissed) return false;
  return view.missing || (view.firstRun && view.checks.some((check) => !check.ok));
}

export type KeelInstallResult = { ok: true } | { ok: false; error: string };

export const KEEL_NOT_INSTALLED_CHIP = 'keel: not installed';
export const KEEL_LINK_DRIFT_CHIP = 'keel: link drift (run ~/git/keel/bin/link --check)';
export const KEEL_UPDATE_CHIP = 'keel: update available';
export const KEEL_UPDATE_COMMAND = '~/git/keel/bin/keel update';
export const KEEL_LESS_BADGE = 'ungated (keel not installed)';
export const KEEL_DRIFT_BADGE = 'ungated (keel link drift)';

export const KEEL_README_COMMANDS = [
  'git clone https://github.com/flareshin/keel ~/git/keel',
  'cd ~/git/keel',
  'claude plugin marketplace add ~/git/keel',
  'claude plugin install keel@keel',
  'bin/link --plugin',
  'bin/link --write --plugin',
  'bin/link --check',
].join('\n');

export function isKeelMissing(checks: readonly KeelCheckView[]): boolean {
  return KEEL_MISSING_CHECK_IDS.some((id) => checks.find((check) => check.id === id)?.ok !== true);
}

export function keelChipText(view: KeelSetupView | undefined): string | null {
  if (view?.state !== 'read') return null;
  if (view.status === 'link_drift') return KEEL_LINK_DRIFT_CHIP;
  if (view.status === 'not_installed') return KEEL_NOT_INSTALLED_CHIP;
  return view.update.kind === 'available' ? KEEL_UPDATE_CHIP : null;
}

export function keelLessBadge(view: KeelSetupView | undefined): typeof KEEL_LESS_BADGE | typeof KEEL_DRIFT_BADGE | null {
  if (view?.state !== 'read' || view.registry.kind !== 'none') return null;
  if (view.status === 'link_drift') return KEEL_DRIFT_BADGE;
  return view.status === 'not_installed' ? KEEL_LESS_BADGE : null;
}
