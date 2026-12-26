import path from 'node:path';
import { isPlainObject } from '../settingsEnv.ts';
import type { Params } from './appServerClient.ts';

export const CODEX_FEATURES_OFF = ['apps', 'plugins', 'image_generation', 'hooks'] as const;
export const CODEX_APPROVAL_POLICY = 'on-request';
export const CODEX_APPROVALS_REVIEWER = 'user';
const CREDENTIALS_FILE = 'auth.json';

export function codexServerArgs(): string[] {
  return ['app-server', ...CODEX_FEATURES_OFF.flatMap((feature) => ['--disable', feature]), '--config', 'web_search="disabled"', '--config', 'notify=[]'];
}

export interface CodexLimits {
  cwd: string;
  codexHome: string;
  profile: string;
  mcpServers: readonly string[];
}

export function limitedThread({ cwd, codexHome, profile, mcpServers }: CodexLimits): Params {
  return {
    cwd,
    approvalPolicy: CODEX_APPROVAL_POLICY,
    approvalsReviewer: CODEX_APPROVALS_REVIEWER,
    config: {
      default_permissions: profile,
      permissions: { [profile]: { filesystem: { ':root': 'read', [path.join(codexHome, CREDENTIALS_FILE)]: 'deny' } } },
      mcp_servers: Object.fromEntries(mcpServers.map((name) => [name, { enabled: false }])),
    },
  };
}

export function mcpServersIn(configRead: Params): string[] | null {
  if (!isPlainObject(configRead.config)) return null;
  const servers = configRead.config.mcp_servers ?? {};
  return isPlainObject(servers) ? Object.keys(servers) : null;
}

export function isLimited(thread: Params, profile: string): boolean {
  const { sandbox, activePermissionProfile, approvalPolicy, approvalsReviewer } = thread;
  return (
    isPlainObject(sandbox) &&
    sandbox.type === 'readOnly' &&
    sandbox.networkAccess === false &&
    isPlainObject(activePermissionProfile) &&
    activePermissionProfile.id === profile &&
    approvalPolicy === CODEX_APPROVAL_POLICY &&
    approvalsReviewer === CODEX_APPROVALS_REVIEWER
  );
}
