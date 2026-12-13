import type { SettingsFinding, StartRefusal } from './ipc.ts';

export function settingsFindingText(finding: SettingsFinding): string {
  switch (finding.kind) {
    case 'forbidden_env':
      return `${finding.variable} in ${finding.file}`;
    case 'plugin_dirs_unconfirmed':
      return `CLAUDE_CODE_PLUGIN_DIRS in ${finding.file} is not a value you confirmed`;
    case 'credential_helper_forbidden':
      return `${finding.key} in ${finding.file}: a setting that makes claude run a command, allowed only in user settings`;
    case 'credential_helper_unconfirmed':
      return `${finding.key} in ${finding.file} is not a value you confirmed`;
    case 'unreadable':
      return `${finding.file} could not be read (${finding.detail})`;
    case 'keel_plugin_disabled':
      return `enabledPlugins["keel@keel"] in ${finding.file} turns keel off for this worktree`;
    case 'hooks_disabled':
      return `disableAllHooks in ${finding.file} turns every hook off, keel's included`;
  }
}

function keelMissingTitle(refusal: Extract<StartRefusal, { kind: 'keel_missing' }>): string {
  switch (refusal.cause) {
    case 'not_installed':
      return 'keel is not installed, so this session would run without keel hooks.';
    case 'link_drift':
      return `keel's links have drifted (${refusal.causeDetail}), so keel hooks may not run. Run ~/git/keel/bin/link --check in your own terminal.`;
    case 'project_disabled':
      return `${refusal.causeDetail} turns keel@keel off, so this session would run without keel hooks.`;
    case 'hooks_disabled':
      return `disableAllHooks in ${refusal.causeDetail} turns every hook off, so this session would run without keel hooks.`;
  }
}

function keelMissingRefusalText(refusal: Extract<StartRefusal, { kind: 'keel_missing' }>): { title: string; detail: string } {
  const title = keelMissingTitle(refusal);
  switch (refusal.reason) {
    case 'listed':
      return { title, detail: `This repo (${refusal.detail}) is listed in gated-repos.tsv. Fix keel, then start the session again.` };
    case 'origin_unknown':
      return { title, detail: `gated-repos.tsv lists repos, and ${refusal.detail}, so this worktree cannot be checked against it.` };
    case 'registry_broken':
      return { title, detail: `gated-repos.tsv cannot be used (${refusal.detail}), so every repo is refused.` };
  }
}

export function refusalText(refusal: StartRefusal): { title: string; detail: string } {
  if (refusal.kind === 'dev_build') {
    const gate = refusal.gate === 'gated' ? 'a gated repo' : `a repo whose gate is unknown (${refusal.detail})`;
    return { title: 'Dev build cannot host sessions on gated repos. Use the packaged build.', detail: `This worktree is in ${gate}.` };
  }
  if (refusal.kind === 'keel_missing') return keelMissingRefusalText(refusal);
  const finding = refusal.finding;
  switch (finding.kind) {
    case 'forbidden_env':
      return { title: `A settings file sets ${finding.variable}`, detail: settingsFindingText(finding) };
    case 'plugin_dirs_unconfirmed':
      return { title: 'CLAUDE_CODE_PLUGIN_DIRS needs your confirmation', detail: settingsFindingText(finding) };
    case 'credential_helper_forbidden':
      return { title: `A project or local settings file sets ${finding.key}`, detail: settingsFindingText(finding) };
    case 'credential_helper_unconfirmed':
      return { title: `${finding.key} needs your confirmation`, detail: settingsFindingText(finding) };
    case 'unreadable':
      return { title: 'A settings file could not be read', detail: settingsFindingText(finding) };
    case 'keel_plugin_disabled':
      return { title: 'A project or local settings file turns keel off', detail: settingsFindingText(finding) };
    case 'hooks_disabled':
      return { title: 'A settings file turns every hook off', detail: settingsFindingText(finding) };
  }
}
