export const KEEL_CHECK_IDS = ['checkout', 'cli', 'plugin', 'link', 'node', 'jq'] as const;
export type KeelCheckId = (typeof KEEL_CHECK_IDS)[number];

export const KEEL_MISSING_CHECK_IDS: readonly KeelCheckId[] = ['cli', 'plugin', 'link'];

export interface KeelCheckView {
  id: KeelCheckId;
  label: string;
  ok: boolean;
  detail: string;
}

export type KeelRegistryView = { kind: 'none' } | { kind: 'rows'; count: number } | { kind: 'broken'; detail: string };

export type KeelSetupView =
  | { state: 'checking' }
  | {
      state: 'read';
      checks: KeelCheckView[];
      missing: boolean;
      registry: KeelRegistryView;
      firstRun: boolean;
      dismissed: boolean;
      installAvailable: boolean;
    };

export type KeelInstallResult = { ok: true } | { ok: false; error: string };

export const KEEL_NOT_INSTALLED_CHIP = 'keel: not installed';
export const KEEL_LESS_BADGE = 'ungated (keel not installed)';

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

export function showsKeelLessBadge(view: KeelSetupView | undefined): boolean {
  return view?.state === 'read' && view.missing && view.registry.kind === 'none';
}
