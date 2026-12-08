# binnacle — design

Version 0.5 (2026-12-07). The Korean design document this was translated from passed independent review after four rounds. Where this file and the code disagree, fix one of them in the same change.

## 1. What binnacle is

binnacle is a macOS desktop ADE (agent development environment). It runs several Claude Code sessions side by side, each in its own git worktree, and shows next to each one the state of [keel](https://github.com/flareshin/keel) for it:
- whether the branch can ship and why not;
- which review chains passed;
- which chains wait for the owner's approval.

Tools like Orca and herdr run many agents. binnacle adds what was verified and what may ship, so the owner's own steps, approving and deciding to merge, are as fast as possible.

## 2. Decisions

| Topic | Decision |
|---|---|
| Form | Desktop GUI. A TUI is out of scope; the core stays separate from the UI. |
| Stack | Electron + TypeScript: React, xterm.js (WebGL), node-pty, Claude Agent SDK. The M0 spike can overturn this (§8). |
| Sessions | Terminal sessions (the real `claude` CLI in a PTY) and chat sessions (Agent SDK, rendered as messages and cards). |
| keel | keel-only for now. All keel access goes behind one `GateProvider` interface, so a generic provider can follow before open source. |
| Users | A team first, open source later. Personal paths and company data stay out of code; anything machine-specific goes in settings. |
| Tests | `node:test` files at `tests/**/*.test.ts`. That layout is the only one that keel's `keel test` counts *and* its precheck runs (keel `lib/precheck/select.ts:7`, `lib/precheck/testfile.ts:15`). |

Why Electron:
- **keel can verify it.** Among the candidate stacks, keel verifies only TypeScript end to end: its test-summary recognizer counted node and vitest summaries but not cargo, go or XCTest (checked with hand-written summary strings, not real runs), and precheck treats only JS/TS as sources. Rust or Swift would put the security-critical code (the spawn allowlist, the environment, the PTY) where keel cannot look.
- **The memory advantage is doubtful.** tauri-apps/tauri#5889 questions whether Tauri saves memory on macOS at all; the figures quoted from it (Electron 332 MB, Tauri 429 MB) are a reviewer's citation, not checked in the issue body.
- **WKWebView breaks Korean input.** xterm.js#6284 (open): in Safari/WKWebView, Korean syllable composition delivers only the first jamo, which affects Tauri and Wails alike.
- **The Agent SDK is TypeScript.** It runs in the main process with no sidecar.
- **Orca's memory incidents trace mostly to process lifecycle** (#40261, #10493, #19768). Only #38522 and #45761 could plausibly be stack-related.

## 3. Scope

In the MVP:
- projects and worktrees (removing a worktree only after a confirmation);
- several sessions per worktree;
- session state (working, waiting for input, ended, error) and per-session memory;
- a gate panel and an approval queue;
- a diff against the integration base;
- notifications when a session waits for input and when a review verdict lands;
- one window, full width at every monitor size.

Not in the MVP:
- code editing (no LSP, debugger or extensions);
- bots, mobile, Monaco and `<webview>`;
- agents other than Claude Code;
- remote approval (keel approval needs Touch ID at the Mac);
- Windows and Linux.

## 4. Structure

- **One window, one renderer** (React). It shows the sidebar, session tabs (terminal or chat), the gate panel and the diff.
- **The main process (Node) holds the core:**
  - `ProjectStore`: settings under `~/Library/Application Support/binnacle/`, with no commands, paths or environment in it.
  - `WorktreeManager`: the git CLI.
  - `SessionManager`: PTY and SDK sessions, one process group each.
  - `GateProvider`, implemented as `KeelGateProvider`.
- **The renderer runs with contextIsolation and sandbox, and reaches main only through a typed preload and an allowlist of IPC calls.** Commands run from a fixed table through `execFile`. No approve, push or merge function exists at all.

```ts
interface GateProvider {
  status(worktree: string): Promise<GateStatus>;   // ready, risk, reasons
  chains(repo: string): Promise<ReviewChain[]>;    // verdict, approved, score (unverified)
  approvalQueue(): Promise<ReviewChain[]>;         // from `show`: PASS, unapproved, auto_merge repos left out
  events(): AsyncIterable<GateEvent>;              // denies, verdicts, test runs
  approveHint(chain: ReviewChain): ApproveHint;    // text for the owner to type; binnacle never runs it
}
```

### 4a. Chat sessions

- **Start.** Use the Agent SDK with `pathToClaudeCodeExecutable` (a pinned path) and `env` (the allowlist). Set `settingSources` explicitly to `user`, `project` and `local` instead of relying on the SDK default. Whether keel's plugin hooks then load is unverified until spike ④ checks it on a real plugin install.
- **Fallback.** If hooks do not fire, use `claude -p --input-format stream-json --output-format stream-json` instead. keel already runs `claude -p` with hooks on.
- **Background ceiling.** Set `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` in the allowlisted environment and let binnacle enforce its own timeout. Print mode otherwise stops background tasks 10 minutes after the last turn. Whether this ceiling also applies on the SDK path is unverified.
- **Permission cards.** Render permissions from `canUseTool`. A card allows once or for the rest of this session; binnacle never stores "always allow" past the session. Since stage 15 the same card is also reached through a `PermissionRequest` hook binnacle registers with the SDK (see §10, Stage 15 additions): with `permissions.denyInsteadOfPrompting` in the owner's claude settings, claude never calls `canUseTool` and denies at once, and the hook is the path its own setting text names for an app. The owner's answer, the session allowance and the absence of a stored allow are the same on both paths. With the setting off claude asks both ways about one tool call; binnacle keeps one card per tool call (the same tool-use id, tool and input) and one answer settles both.
- **Blocked cards.** Hooks run before `canUseTool`, so a keel deny appears as its own "blocked" card.
- **Rendering.** Markdown has no raw HTML. The CSP is `default-src 'self'; img-src 'self' data:`. `setWindowOpenHandler` denies new windows, and external links open only after a confirmation that shows the URL.

## 5. keel integration and security

binnacle never writes keel evidence and never runs push, merge or approve.

### Trust tiers

| Data | Source | Tier |
|---|---|---|
| Push readiness and reasons | `keel evidence check --repo` | keel's judgment. Exit 0 = ready, 1 = not ready, anything else = unknown. `gated:false` is shown as "ungated". |
| Chains and approval | `keel evidence show --repo` | Signed: approval and promote evidence only (Touch ID key), which `show` reports as `approved`. Everything else is keel's judgment. |
| Hook denies | `logs/keel-fires.jsonl` | keel's judgment, joined to tabs by `session`. |
| Scores, findings, test counts | `logs/keel-review-scores.jsonl`, `keel-findings.jsonl`, `keel-tests.jsonl` | Unverified. Shown as such and never used for a decision. |

"keel's judgment" means unsigned evidence in a store git-guard protects by checking command spelling, which an interpreter can bypass (keel DESIGN 5.6a). Badges and the queue built from it are display-only.

### Approval

- **The renderer is untrusted.** It draws agent content (chat markdown, diffs, agent terminals), so it cannot be trusted.
- **Main shows the approval.** When the owner picks a queue entry, main re-reads `keel evidence show` and opens a native `dialog`, which the renderer cannot draw. The dialog shows:
  - the `keel approve <id>` text;
  - the Touch ID prompt text;
  - the chain's repos, head verdict and evidence id.
- **The owner types the command into their own Terminal.app.** There is no copy button, because an agent can rewrite the clipboard with `pbcopy`. For more certainty, the owner runs `keel evidence show --root <id>` there first.
- **binnacle has no owner terminal of its own.** Push and merge work the same way.
- **Chain ids are re-read from `show` and validated.** They must match `^[A-Za-z0-9._-]{8,64}$`. No agent-chosen string, such as a branch name, goes into the approve text.
- **Touch ID (or the login password) proves presence, not intent.** The prompt text lets the owner tell binnacle's request apart from an agent's.

### Process environment

- **Allowlist.** Sessions and keel CLI calls start with a fixed environment variable allowlist. `NODE_OPTIONS`, `KEEL_*` and `KEEL_TEST_*` are removed. `KEEL_DATA_DIR`, `KEEL_OVERLAY_DIR` and `CLAUDE_CONFIG_DIR` are set explicitly.
- **Login-shell values.** These are read once from the login shell, shown in the UI, and treated as untrusted, because rc files are agent-writable. binnacle warns when they change.
- **Inherited limit (keel DESIGN 5.6a Limits).** A settings `env` block also changes the hooks' environment, and an agent can write its worktree's `.claude/settings.local.json`. binnacle therefore:
  - reads every settings source before each spawn and refuses to start when it sets a removed name;
  - watches those files while a session runs and stops the session when one appears;
  - never restarts a session automatically after a settings change.
  
  keel-side prerequisite: a config-guard `env` check.
- **Pinned paths.** binnacle runs `keel`, `node` and `claude` by pinned path. Hook commands still use the `node` on `PATH`, as keel registers them.
- **Git calls.** Only these subcommands are allowed: `worktree`, `status`, `diff`, `log`, `fetch` and `rev-parse` (later stages added `remote`, `ls-remote`, `merge-base` and `ls-files`, each for one or two read-only entries; §10 names them). Every call passes `-c core.fsmonitor=false`. No push, merge, force or hook disabling; a test in this repo pins the allowlist. A post-checkout hook run by `worktree add` is in the bypass class keel already accepts (DESIGN 5.7a).
- **Electron Fuses**, in packaged builds:
  - `RunAsNode`, `EnableNodeOptionsEnvironmentVariable` and `EnableNodeCliInspectArguments` are off;
  - `EnableEmbeddedAsarIntegrityValidation` and `OnlyLoadAppFromAsar` are on.
  
  Unverified until the spike reads them back.
- **Dev builds.** A dev build (`electron .`) runs from an agent-editable checkout with no fuses, so it never hosts sessions on gated repos.
- **Terminal output.** OSC 52 is off in agent PTYs. The clipboard is untrusted, since an agent can also write it with `pbcopy`.
- **macOS permissions.** binnacle requests no TCC permissions (child processes may inherit them; unverified).

### keel-side prerequisites (small keel branches)

- A merge-readiness CLI (`check` only judges push).
- The registry's `auto_merge` flag in `show`. Today `show.auto_merge` is a landing record. binnacle also shows registry changes, since the registry is agent-writable.
- A config-guard `env` check.

## 6. Memory and process rules

- **Concurrent sessions.** binnacle caps how many run at once.
- **Process groups.** Each session gets its own process group, killed whole when the session closes or the app quits.
- **Orphans.** binnacle reaps orphans from an earlier run at startup.
- **No daemon (MVP).** binnacle runs no daemon and no KeepAlive in the MVP. A restart has a count cap and backoff, and there is no restart after a settings change.
- **Terminals.** Scrollback is capped, and the resources of hidden terminals are released.
- **Memory budget.** binnacle shows memory per session and for its own processes. Main samples it against a warning threshold and a budget: it warns at the threshold and reloads the renderer when the budget is exceeded.
- **Tests.** PTY, Electron and SDK sit behind interfaces that tests fake, because precheck runs plain node, where an Electron-ABI node-pty may not load (unverified). The real modules are checked by the packaged-build spike and by hand.

## 7. Open questions

- **Session state source.** Claude Code hook events tell binnacle when a session works, waits or stops. `hooks` in settings.json is keel-owned and a direct edit counts as drift, so binnacle registers its hooks through an overlay `settings/*.json` fragment (keel DESIGN (g)). Agents can forge these events, so they are hints: binnacle re-reads keel and the process state. A Stop event does not mean the session ended, since ship-gate's Stop hook can continue the turn.
- **Do teammates use keel?** Owner confirmation needed. If not, binnacle needs a no-gate mode. M5 assumes they have keel, the overlay and `install-approver` (which needs sudo).
- **Repository.** Personal GitHub (private `flareshin/binnacle`), with no company data, since it will be open-sourced.
- **Overlap with the Claude desktop app** (worktree sessions, diff, chat). binnacle does not try to match its chat polish. Its reason to exist is the gate panel, the approval queue, many repos in one view, and the invariants above.

## 8. Milestones

No schedule estimates yet; they are set from the real pace after M0.

| Stage | Content | Done when |
|---|---|---|
| Prerequisites | keel branches from §5. Register this repo in the overlay's `gated-repos.tsv` from the owner's terminal once M0 has its first test (owner decision 2026-12-07; `tests` is `required`). | Each keel branch passes keel's gate. |
| M0 skeleton + spike | One window, one PTY session, one SDK chat session, the allowlist, the settings `env` scan, the data paths and the Fuses. Measures: ① to ⑦ below. | ①②③ recorded and inside the overturn bounds. ④ passes, or passes after switching to stream-json. ⑤⑥⑦ pass, with ⑥⑦ on the fused packaged build and the fuses read back. |
| M1 parallel sessions | Projects, worktree creation, session tabs, badges, lifecycle, a session cap. | Three sessions run in three worktrees. Closing one leaves no child processes (test). |
| M2 gate panel | `check` and `show`, deny events, the session to tab map, unverified labels, registry-change display. | Panel values equal `keel evidence check/show` output on a real keel worktree (automated comparison). |
| M3 chat sessions | Messages, tool calls, and permission, question and blocked cards; switching to a terminal session in the same worktree. | A stub test renders the cards. Live: a git-guard-denied write shows a blocked card and the same fires line in the panel. |
| M4 approval, diff, notifications | The queue, the native approval dialog, the diff, notifications. | Automated: a fake GateProvider checks the dialog text that main re-read, the Touch ID text and the queue refresh. The env allowlist has no test-only bypass. Manual: the owner approves once with real Touch ID in Terminal.app; the entry leaves the queue and `show` reports `approved: true`. |
| M5 team release (superseded by the stage 14 distribution decision in §10: direct download, no Apple account) | Signing, notarization, Squirrel.Mac auto-update, a node-pty rebuild per Electron version in CI, install docs. | One teammate installs it and completes the M4 flow. |

M0 spike measures:
1. **Soak.** 8 sessions for 24 h. Sum the Electron processes only, not the `claude` children. Above 1.5 GB, or above 50 MB/h growth after warm-up, the stack decision is reopened: reconsider native Swift, which first needs Swift support in keel.
2. **Throughput.** Replay 50 MB of recorded output into 8 WebGL terminals. Record p95 frame time and input latency.
3. **Korean input.** Type a Korean greeting (annyeonghaseyo, five syllables) with the macOS 2-Set Korean input source, then Ctrl+C, Esc and Ctrl+J. If the IME breaks and cannot be fixed, reopen the stack decision the same way.
4. **SDK and hooks.**
   - On a real keel plugin install, a keel hook writes a fires line from an SDK session.
   - A background task longer than 10 minutes survives.
   - `canUseTool` renders a card.
   - With `RunAsNode` off, the native `claude` runs.
5. **keel tests.** `keel test -- node --test …` counts more than 0. `keel precheck run` exits 0 with at least one mutant killed.
6. **Allowlist.**
   - An unlisted IPC call is refused.
   - `ps eww` shows only allowlisted variables.
   - A forbidden `env` in `settings.local.json` refuses the start, and stops a running session.
   - Measure whether a live `env` change reaches hook processes. If it does, measure whether the watcher stops the session before the next tool call; that must pass. If it cannot, work past M1 waits for keel's config-guard `env` check.
7. **Quit.** After quit, no `claude` processes remain.

## 9. Sources

- **Orca** (stablyai/orca): MIT, TypeScript. Its package.json lists electron 45.6.1, node-pty, @xterm/xterm, monaco-editor and react (`gh api`, 2026-12-07). Memory issues #40261, #10493, #19768, #38522 and #45761. #16630 was retracted by its reporter.
- **herdr** (ogulcancelik/herdr): Apache-2.0, Rust.
- **Cursor 3.x** Agents Window: changelog 3.0. Memory reports come from forum search snippets, not read in full.
- **keel@fdf275d7:** `docs/DESIGN.md` §5.6, §5.6a, (c), (e), (f), (g); (i); `lib/evidence/{testrun,readiness,registry,cli,verify}.ts`; `lib/precheck/{select,testfile,consumers}.ts`; `tests/approver-preload.ts`; `hooks/config-guard`.

## 10. Unreviewed draft (2026-12-07, overnight build)

Accepted by a Fable decision while the owner was away; not part of the reviewed v0.5. Each line needs the owner's review.

- An agent terminal's PTY runs `claude` directly, never a shell; when it exits the tab is read-only.
- A worktree with uncommitted changes cannot be removed (the git allowlist has no force). Removing a project only drops it from binnacle's list.
- The chat markdown renderer cannot draw badges, cards, buttons or trust marks.
- The gate badge order and the activity mark order (● before ▲ before ◌) follow SCREENS.md.
- Chat has `Stop`; Enter during IME composition never sends. Sessions show `starting…`.
- Recent denies jump to their tab; a closed tab shows "(session closed)". A notification click only focuses.
- The approval dialog shows `keel evidence show --root <id>` and the approve text, with only Close.
- Data directories (Fable decision F2): every spawn sets `KEEL_DATA_DIR` and `KEEL_OVERLAY_DIR`. A non-empty absolute login-shell value wins; otherwise `<home>/.claude` and `<home>/git/keel-overlay`, never derived from `CLAUDE_CONFIG_DIR`. Non-absolute values are dropped. The default applies only at spawn; the change check and the sheet read the raw login-shell values, and an unset one shows as "keel default".
- `keel` and `claude` are found from a fixed in-code candidate list; no settings override.
- App state goes in `state.json` (read fallback: the older `observed.json`): the data-directory values the owner confirmed, the last-seen values, the confirmed `CLAUDE_CODE_PLUGIN_DIRS` value and the spawn records. The confirmation is tied to the values: when the login shell reports different values, the sheet asks again. No executable path is stored. §4's "no paths" becomes "no executable paths".
- Until binnacle reads the registry, every PASS, unapproved chain joined to a live worktree stays in the approval queue (no auto_merge exclusion).
- The approval queue lists each open worktree's `check` root chain joined to `show`, not every unapproved chain in the repo.
- Terminal "waiting for input" is estimated from output silence and marked "(estimated)"; chat state is exact from the stream.
- Stage 2 additions (overnight build, same review status):
  - Settings env policy (Fable decision F2, replaces the stage 2 deny list): the `env` names in user, project and local settings must be on an exact, case-sensitive allowlist with no prefixes: `ANTHROPIC_DEFAULT_SONNET_MODEL`, `ANTHROPIC_DEFAULT_OPUS_MODEL`, `ANTHROPIC_DEFAULT_HAIKU_MODEL`, `ANTHROPIC_MODEL`, `CLAUDE_CODE_DISABLE_SHELL_HEAD_START`, `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE`, `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`, `CLAUDE_CODE_PLUGIN_DIRS`, `CLAUDE_CODE_PLUGIN_DIR_WATCH`, `CLAUDE_CODE_STRICT_INLINE_SHELL_RM_PROMPT`. Any other name, `HOME` included, refuses the start or stops the running session, naming the variable and the file. `CLAUDE_CODE_PLUGIN_DIRS` is allowed only in a user settings file, and its value must equal the last value the owner confirmed in a sheet; a new value refuses or stops until confirmed. Each allowed name fails keel's hook-environment pattern `NODE_OPTIONS|PATH|KEEL_*|DYLD_*` (a test checks it). A settings file that exists but does not parse also refuses the start (fail closed). The watcher polls every 250 ms.
  - The git table is fixed per entry: `worktree list --porcelain`, `rev-parse --show-toplevel`, `fetch --all --quiet` (with `-c core.sshCommand=ssh -c credential.helper= -c protocol.ext.allow=never`), `rev-parse --symbolic-full-name --remotes|--branches`, `rev-parse --verify --quiet refs/heads/<branch>`, `status --porcelain=v1 -z --untracked-files=all`, `worktree add -b <branch> -- <path> <base>` and `worktree remove -- <path>`. Any future `diff` or `log` entry must carry `--no-ext-diff --no-textconv`. A test pins every entry and asserts that push, merge, `--force` and approve cannot be built.
  - A new worktree goes in a sibling folder `<repo>-<branch>`, with `/` in the branch replaced by `-`.
  - The login shell is read with `-l -i -c` (stdin closed, 10 s timeout), so `.zshrc` exports count; when that fails it falls back to `-l -c` (`.zprofile` only). The title bar popover says which startup files were read.
  - A dev build refuses gated and `unknown` repos; `unknown` means `keel evidence check` exited with anything other than 0 or 1, or its exit code disagreed with its `ok` field.
  - When `fetch` fails, the new-worktree sheet still lists the branches already known, labelled "not fetched" with git's first line.
- Stage 3 additions (overnight build, same review status):
  - The gate is read with `keel evidence check --repo <worktree>` and `keel evidence show --repo <project root> --root <id>`, on worktree focus, every 30 s, and when a session ends a turn. keel's output does not name the evidence store path, so binnacle polls instead of watching. Any shape it does not recognize reads as `unknown`, never as ready.
  - The gate panel uses words only. "signed approved" comes only from `show.approved`; `show.auto_merge` (a landing record) is never read, and the `auto-merge PASS*` badge is never shown. The tests row is repo-level (`show.tests` is not tied to a HEAD).
  - Recent denies come from `<KEEL_DATA_DIR or ~/.claude>/logs/keel-fires.jsonl` (last 512 KB, deny rows whose session is one binnacle started in that worktree); the score comes from `keel-review-scores.jsonl` and is labelled unverified.
  - Chain ids must match `^[A-Za-z0-9._-]{8,64}$`; others are dropped and logged. Before the dialog opens, main re-reads `show --root` for every open project root and refuses if the queued repo no longer lists the chain or any repo holding it is not PASS and unapproved; a root that could not be read is listed in the dialog as "Not read".
  - The dialog's repos and the Touch ID text list every open project holding the chain; a repo holding it that is not open in binnacle is not listed.
  - The window opens before the runtime is ready and the title bar shows "reading login shell…"; session start and project actions wait for orphan reaping, the login shell and project restore.
  - A new terminal is measured in the pane before spawning (same xterm options and renderer as the real one), spawned at that size, and attached to its output only after its first fit.
  - A recorded orphan is killed only when its pid and start time match the spawn record and its parent is launchd; records survive a failed process scan. After quit closes the sessions the app exits at once.
- Stage 4 additions and review fixes (overnight build, same review status):
  - Memory: the title bar chip and a banner warn from 90% of the 1.5 GB budget and say "over budget" above it. The renderer reload that §6 describes for an exceeded budget is deferred: binnacle only warns.
  - `state.json` also records, per worktree path, the full base ref binnacle created the worktree from; the diff drawer diffs against it, and only worktrees binnacle did not create fall back to origin/HEAD (or local main/master). Git receives full refs (`refs/remotes/<x>`, `refs/heads/<x>`); the drawer shows the short name.
  - The full file diff stops at 20000 lines with a notice. The waiting notification names the worktree folder in printable ASCII, at most 40 characters.
- Stage 5 additions (overnight build, same review status):
  - Chat uses Agent SDK `query()` (exact pin 0.3.337) with `pathToClaudeCodeExecutable` set to the pinned claude, the spawn allowlist as the whole `env` plus `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0`, `settingSources` user/project/local, `permissionMode: 'default'`, `canUseTool` and hook events. The child is spawned detached and its group is killed on close and quit. The same settings scan and watcher apply as for terminals.
  - Packaged chat is refused on gated and `unknown` repos until a probe shows keel hooks fire in SDK sessions. (Lifted in stage 14 after the probe.)
  - "Allow for this session" is kept in main memory; nothing is written to settings. (Key corrected in stage 6.)
  - Chat markdown renders through a whitelisted tree: no HTML, no remote images (text plus URL), links as text plus URL, headings at most h3.
  - Blocked cards come from `keel-fires.jsonl` deny rows for the chat's session id.
  - The renderer loads from `app://binnacle/index.html`; the `GrantFileProtocolExtraPrivileges` fuse is off.
  - Switching to a terminal tab no longer focuses it; ⌘L does.
- Stage 6 review fixes (overnight build, same review status):
  - Accepted limit: allow rules and hooks in agent-writable settings (the worktree's `.claude/settings.json` and `.claude/settings.local.json`) bypass the permission cards. While a terminal or chat runs, the settings watcher compares their `permissions` and `hooks` with the values it last saw (first read at the first tick) and shows a banner "settings changed: permissions/hooks" on each change. It does not stop the session. Changes in user settings are not flagged.
  - "Allow for this session" is keyed on the tool plus the canonical JSON (sorted keys) of the whole input, so only an identical call is allowed without a card. A call with no target field to show (command, file path, path, pattern, URL, query, description) gets only Allow once and Deny.
  - The permission card shows the tool input as JSON, cut to its first 2000 characters, as plain wrapped text below the target.
  - A question request with no readable question or more than four is denied at once with a notice card.
  - The data chip says "(default)" when the login-shell `KEEL_DATA_DIR` is unset or dropped.
- Stage 7 additions (overnight build, same review status):
  - Credential helpers: the top-level settings keys that make Claude run a command for credentials (`apiKeyHelper`, `awsAuthRefresh`, `awsCredentialExport`, `gcpAuthRefresh`, `otelHeadersHelper`, `proxyAuthHelper`, the SDK 0.3.337 settings schema's credential helpers) refuse the start or stop a running session when they appear in project or local settings, naming the key and the file. In a user settings file each is allowed but pinned per file and key to the value the owner confirmed in a sheet; `state.json` keeps only its SHA-256, never the value, and logs name only the key and file. A changed value refuses or stops until confirmed again. Not covered: nested MCP `headersHelper`, admin-only `policyHelper`, and `processWrapper` (ignored by Claude Code in project and local settings).
  - Auth visibility: a chat reads `apiKeySource` from the SDK `init` message and calls `accountInfo()` once. A neutral chip in the chat message box footer and the title bar shows `claude: <plan>`, the provider when it is not `firstParty`, `Console key` for `/login managed key`, or the cloud provider; `ANTHROPIC_API_KEY` and `apiKeyHelper` turn it amber and name the source. The email is shown only in the chip's popover and is never logged; `chat.auth` logs the other fields and flags legacy key sources. No account (first-party with no plan, token or key) or an `authentication_failed` turn shows "Not signed in to Claude. In Terminal.app run `claude`, then `/login`." binnacle has no login UI and does not run `claude auth status`.
  - Modal sheets are centred in the window.
- Stage 8 additions (overnight build, same review status):
  - Chat passes `systemPrompt: { type: 'preset', preset: 'claude_code', snapshot: true }`, so it runs with Claude Code's own system prompt. Without it, SDK 0.3.337 sends an empty custom prompt. With `project` in `settingSources`, CLAUDE.md loads (SDK documentation; not observed in a live turn).
  - Splitters sit between the sidebar and the center and between the center and the gate panel. Each is a focusable separator: drag, arrow keys in 16 px steps, Home/End for the limits, double-click for the default. Sidebar 210–320 px (default 248), gate panel 248–360 px (default 288). The center keeps at least 440 px; when stored widths do not fit, the gate panel shrinks first. A rail has no splitter. Widths are kept in `state.json` (`paneWidths`, `null` for the default) through `ui:pane-width`, which main validates.
- Stage 8 review fixes (overnight build, same review status; supersedes "confirmed in a sheet" for plugin dirs and credential helpers above):
  - `CLAUDE_CODE_PLUGIN_DIRS` and user credential helpers are confirmed only in a native `dialog.showMessageBox` that main opens. The renderer may only ask main to open it (`plugin-dirs:confirm` with no argument, `credential-helper:confirm` with the key). The dialog's "Not now" is the default and cancel button. Main pins the value the dialog showed, and only when the owner presses "Use this value". One owner dialog at a time; an empty or over-4096-character value opens none.
  - The renderer never receives a credential helper's value: the snapshot carries the key, the file and the first 12 hex characters of its SHA-256. The dialog never partly hides a value it lets the owner pin. A value containing a credential shape (`sk-ant-`, `glpat-`, `xox?-`, `api_key_` plus one run of 24 or more letters and digits, `Bearer` and a token after any whitespace, a URL password or a JWT; any case) gets a Close-only dialog that names the kinds, shows the value with only those spans replaced by `[<kind> hidden]`, and pins nothing, so the session stays refused until the secret moves out of settings. Any other value is shown verbatim and in full, with the line "Contains a long encoded string that may be a secret." when it has a long hex or mixed-case base64 run. A value over 1024 characters is refused before any pattern runs, as too long to review in a native alert. Every character outside printable ASCII (0x20–0x7E), NBSP and lookalike letters included, is shown as `\u{XXXX}`, with the line "Contains non-ASCII characters (shown escaped). Check the path carefully." Logs record the key, the file and the answer, never the dialog text.
  - Auth: an email, a subscription, a token source, any key source (legacy ones included) or a non-`firstParty` provider counts as signed in; "not signed in" is shown only for a plainly empty account or after an `authentication_failed` turn. When the source is `apiKeyHelper` or `ANTHROPIC_API_KEY`, the failure notice and chip name that source instead of `/login`. A turn ending `success` with `is_error` false and no auth error clears the failure. The chip shows amber when either the init or the account key source warrants it.
  - Pane splitters save the width on keyup, on blur or 400 ms after the last key press, not on every press.
- Stage 9 additions (overnight build, same review status; owner requirement 2026-12-07 "keel is optional but expected", rules from Fable decision F3):
  - Answers §7 "Do teammates use keel?": keel is optional. binnacle runs without it under the keel-less rule below and offers to install it.
  - keel is **missing** when any of these fails: the keel CLI is found in the fixed candidate list; `enabledPlugins["keel@keel"]` is `true` in `settings.json` of the user config dir sessions get, the spawn env's absolute `CLAUDE_CONFIG_DIR`, else `~/.claude` (the same resolution the settings scan uses; only the boolean is read); `~/git/keel/bin/link --check` exits 0. It is checked at startup and before every session start, never cached. The sheet also shows the checkout at `~/git/keel`, node 24 or newer and jq, which do not count toward missing.
  - Per worktree, keel also counts as missing when the worktree's `.claude/settings.json` or `.claude/settings.local.json` has its own `enabledPlugins["keel@keel"]` that is not `true`, or an `enabledPlugins` that is not a plain object (fail closed); the keel-less rule then decides for that worktree. A session admitted with keel present stops (finding `keel_plugin_disabled`, no restart) when either file gains such a key while it runs, or whenever `keel@keel` in the resolved user config dir's `settings.json` is not `true` (no baseline, first tick included; an empty or missing file gets the 2-tick grace of an unreadable one). A session admitted keel-less is not stopped by it. Over-stop accepted: the stop applies even when the repo is not listed.
  - Link drift: when the CLI and plugin pass and `bin/link --check` exits 1, keel still counts as missing (refused the same way) but the state is `link_drift`: the chip reads `keel: link drift (run ~/git/keel/bin/link --check)`, the no-registry badge `ungated (keel link drift)`, and the sheet and refusal name the drift. Any other link failure reads as not installed.
  - `claude plugin list --json` is not used: its evaluation was blocked by a keel hook (stage 9 log) and stays an owner-run follow-up, so the settings files above are the only plugin source.
  - `bin/link --check` is read-only (keel `lib/link/cli.ts`: the check branch only reports; writes happen only under `--write`; a marker test found no file changed). Exit codes: 0 no drift, 1 drift, 2 usage error, 3 refused, 70 internal error. Only 0 counts as present; a timeout (30 s) counts as missing.
  - Fixed command table, besides git and keel evidence: `<home>/git/keel/bin/link --check`, `<pinned node> --version`, and `/usr/bin/open -a Terminal <bundled keel-install.command>`. A test pins it, and `main/keelSetup.ts` has exactly one `execFile` call.
  - Keel-less rule, which replaces the gate path only while keel is missing (so the dev-build `unknown` refusal and the packaged chat refusal do not apply then):
    - registry `<KEEL_OVERLAY_DIR>/gated-repos.tsv` absent, or with no data rows: every repo runs, and the worktree badge reads `ungated (keel not installed)`;
    - rows present: no terminal or chat, packaged or dev, starts in a worktree whose origin key matches a row; other repos run;
    - a registry that exists but cannot be read, has no `origin` header as the first content line's first field, or has a row with an empty first field refuses every repo; a worktree whose origin cannot be read is refused;
    - an existing but empty registry file counts as no registry. "Broken" refuses only in keel-missing mode; with keel present, keel's own gate decides.
  - Registry parser: blank and `#` lines are skipped, only the first tab field is read, and the `gate` column is ignored (a row with the gate off still refuses; accepted over-refusal). Key: the origin URL's last two path segments, `.git` removed, lowercased. A test checks parity with keel's `normalizeRepoKey` on copied fixtures, and a second test, only when `~/git/keel/lib/evidence/registry.ts` exists, imports it inside the test and compares over 5000 generated origins; binnacle's own code does not import keel.
  - The git table adds `remote get-url origin` (entry `originUrl`). With stage 2's table this supersedes §5's subcommand list: `remote` is now allowed, pinned to that one entry.
  - The setup screen no longer requires keel, only claude.
  - Install sheet: shown on first run and whenever keel is missing, unless dismissed in this run. Checks read "pass" (neutral) or "missing" (amber); there is no green and no ✓. Buttons while keel is missing: Install keel, Copy commands, Check again, Continue without keel. When every check passes (owner decision 2026-12-07) the install text, the commands, Install keel and Copy commands are left out, and the buttons are Check again and Close, with Update keel first while an update is available. "Continue without keel" only dismisses; the amber title-bar chip `keel: not installed` reopens the sheet. `state.json` records `keelSetupSeen` once the sheet is dismissed.
  - Install keel: main runs `/usr/bin/open -a Terminal` on the bundled `keel-install.command` (`extraResources`, outside the asar). The IPC carries no command, path or argument. `open -a` was chosen over `osascript … do script` because it sends no Apple Events, so it needs no Automation (TCC) consent, in line with §5. A dev build refuses Install and points to Copy commands. The script mirrors the keel README (clone, marketplace add, plugin install, `bin/link --plugin`, `bin/link --write --plugin`, `bin/link --check`), skips steps already done, prints each command, stops at the first failure and never passes `--adopt` or `--force`. The marketplace and plugin checks read one folder, `${CLAUDE_CONFIG_DIR:-~/.claude}`. Before any step it stops, running nothing, when an existing `~/git/keel` is not a git checkout, has an origin other than `https://github.com/flareshin/keel(.git)`, `git@github.com:flareshin/keel(.git)` or `ssh://git@github.com/flareshin/keel(.git)`, or has uncommitted changes, and when `<KEEL_DATA_DIR>/state/keel/link-state.json` records a mode other than `plugin` (absent mode = full); it prints the README and `docs/install.md` guidance and never converts the mode.
  - Clipboard exception: Copy commands writes the fixed README command lines from main (`clipboard.writeText` in `main/index.ts` only). This supersedes §5's "no copy button" for this text only; approve, push and merge text still has no copy button. Second exception (stage 12): the chat message box reads the image files of an owner's paste (`event.clipboardData.files` in `renderer/chat/ChatView.tsx`, one line, pinned by test). It reads no clipboard text and writes nothing; a pasted image is content the owner chose to send to Claude, like typed text.
  - New IPC channels `keel-setup:check`, `keel-setup:install`, `keel-setup:copy` and `keel-setup:dismiss`, none forwarding an argument; refusal kind `keel_missing` with cause `not_installed`, `link_drift`, `project_disabled` or (since stage 14) `hooks_disabled` and reason `listed`, `origin_unknown` or `registry_broken`.
  - The keel CLI path, and with it the gate reader, is resolved once at startup. After installing keel, reopen binnacle.
  - Accepted limit: while keel is missing, a session in an unlisted repo has no keel hooks and can still `git -C` into a listed repo, or push to one as a submodule.
- Stage 11 additions (owner requirement 2026-12-07 "binnacle keeps using keel, so it takes keel's updates"; one reviewer agent, PASS after fixes, no `/lens-review`):
  - binnacle reads keel in place from `~/git/keel`, so a keel the owner updated is already the keel new sessions get. What binnacle adds is noticing a newer keel and leading the owner to keel's own update command. It never pulls by itself: keel's `docs/install.md` keeps the update for the owner's terminal because it changes the hooks every session runs.
  - Update check, read-only, in `main/keelUpdate.ts` through new git table entries run in `~/git/keel`: `rev-parse --verify --quiet HEAD^{commit}` (`headCommit`), `ls-remote --exit-code origin HEAD` (`originHeadCommit`, with the same three `-c` settings as `fetchAll`) and `merge-base --is-ancestor <commit> HEAD` (`headContains`; `<commit>` must be 40 or 64 lowercase hex). The allowed subcommands gain `ls-remote` and `merge-base`, each pinned to that one entry. Nothing is fetched, so the checkout's refs do not change (a test compares `for-each-ref` before and after).
  - Result: `current` when origin's HEAD commit is the checkout's HEAD or an ancestor of it; `available` when the commit is not in the checkout yet (a fourth entry, `commitPresent`: `rev-parse --verify --quiet <commit>^{commit}` exits 1) or is there but not an ancestor (`merge-base` exits 1); `unknown` on any other failure, naming git's `fatal:` line. `unknown` never reads as up to date: binnacle passes no credential helper and no SSH agent, so a private or SSH origin may end there. `checking` while a check runs (the previous answer is dropped at once), `not_checked` before the first check and whenever there is no checkout. When checks overlap, only the one started last sets the result.
  - Accepted limit: the check asks whatever `origin` is and does not test its URL; only the update script refuses a foreign origin. A fork at `~/git/keel` can therefore read "at origin's latest commit" and then be refused by Update keel.
  - Cadence: once at startup, every 6 hours while binnacle stays open, and on Check again. At startup and on Check again it starts after the keel detection; the 6-hour tick reuses the last detection. It is never awaited, so neither the window nor the sheet waits for the network. It is not part of the before-every-session probe and has no say in `missing` or any refusal. The `keel.update_check` log line carries the result.
  - Accepted limit: the comparison is against origin's default branch. `keel update` pulls the upstream of the branch the checkout is on, so on another branch the two can disagree; the Terminal output is then the truth.
  - Alarm (owner request 2026-12-07): when a check finds origin's commit differs from the installed one (`available`), binnacle sends one notice, "keel was updated: origin is at <10 chars>, installed is <10 chars>. Open the keel sheet and press Update keel.", where the owner is looking: the in-app banner while the window is focused (macOS may not show a notification for the frontmost app), otherwise the macOS notification with the banner as fallback. One notice per origin commit per run; a later origin commit notifies again. Clicking it, or Show on the banner, opens the keel sheet (notice target `keel_setup`). A checkout that only has extra local commits on top of origin's is not a difference to update from and gives no notice.
  - The app menu gains "keel Setup and Updates…" (menu command `open-keel-setup`, no shortcut), which opens the keel sheet in every state. Without it an installed keel with no chip left the sheet, Check again and the "could not check" text unreachable once the sheet was dismissed.
  - UI: chip `keel: update available` (only when no missing-keel chip is shown) opens the keel sheet. The sheet shows both commits (10 characters) and an Update keel button, placed first, only while an update is available; a failed check shows its reason and the sentence "This is not a sign that keel is up to date."
  - Update keel: main runs the same `/usr/bin/open -a Terminal` on the bundled `keel-update.command` (the setup command table's Terminal entry now reads `<bundled keel-install.command or keel-update.command>`); channel `keel-setup:update` forwards no argument; a dev build refuses and names the command. The script runs `~/git/keel/bin/keel update`, then the install script's link steps (`bin/link --plugin` and `bin/link --write --plugin`, both skipped when `bin/link --check` already passes, then `bin/link --check`), so a pull that changes the links does not leave binnacle in `link_drift`. Before any step it stops, running nothing, on the install script's refusals (foreign origin, uncommitted changes, non-plugin link mode) and when `bin/keel` or the link state file is absent (never installed: use Install). It never passes `--adopt` or `--force`. When the pull fails it prints the one-time `git -C ~/git/keel pull --ff-only` that keel's doc gives for a checkout older than the update command.
  - The two scripts share `keel-setup-lib.sh` (constants, `run_step`, the refusals), shipped beside them in `extraResources` and sourced by the script's own path with no external tool.
  - After an update: sessions already running keep the keel they started with; new sessions get the new one. binnacle itself does not need a reopen, because the keel CLI path does not change.
- Stage 13 additions (owner request 2026-12-07 "it has to replace the app I use now, at the quality of an app I pay for"; one reviewer agent, no `/lens-review`):
  - Open tabs survive a relaunch. `state.json` gains `openSessions`: per open tab the session id, the worktree path, the kind (`terminal` or `chat`) and the tab label (80 characters at most), validated on read like the rest of the file. A record is written when a session starts and removed when the owner closes the tab or the settings watcher stops the session; quitting leaves it. The list holds the 64 records started or resumed most recently (a tab beyond that does not come back), and nothing is recorded while restore is off. No conversation text, token or environment is stored: the conversation stays in claude's own transcript.
  - At startup, after projects are restored, each record becomes an ended, read-only tab when its worktree is still listed and claude has a saved conversation for that id (`getSessionInfo`, read in the worktree's folder). A chat tab shows the saved history (`getSessionMessages`): owner and Claude text, tool calls with their results, image counts. Subagent messages, question tool calls and claude's own interrupt markers are left out; a tool call with no saved result shows as failed with "no saved result". A terminal tab shows no scrollback. A record whose worktree is gone or that has nothing saved is dropped; one that could not be read is kept for the next launch, and so is every record of an unlisted worktree while the project list was not read or a project reports a problem, so one failed `git worktree list` does not delete tabs.
  - Nothing starts by itself. A restored tab runs no process until the owner presses `Resume session` or `Resume chat`. This keeps §6 "no automatic restarts": a relaunch never spends tokens or starts an agent.
  - Resume goes through the same start path as a new session: the forbidden-`env` settings scan, the dev-build and keel refusals and the session cap. A refusal opens the usual refused tab and leaves the ended tab as it was. An accepted resume runs in place, in the same tab, as `claude --resume <session id>` for a terminal and SDK `resume: <session id>` for a chat (`sessionId` is then not passed; the SDK rejects both together). `--resume <id>` joins `--session-id <id>` as the only arguments binnacle gives `claude`.
  - Resume is offered only where a conversation may exist and the session ended by itself: phase `ended` or `error`. A session stopped by the settings watcher or refused at start is never resumable, in the same run or after a relaunch: a stopped session's record is removed, so its tab does not come back. A resumed chat numbers its new items after the ones it already shows, so earlier messages are never replaced, and it shows only the keel denies logged after the resume.
  - Restore is off when binnacle and its sessions use different Claude config dirs, since binnacle would read another folder's transcripts (`sessions.restore_off` in the log).
  - New IPC channels `session:resume` (session id, columns, rows) and `worktree:open-in` (worktree id and one of `terminal`, `finder`); both check their arguments in main.
  - Open in Terminal and Show in Finder, for the selected worktree: main runs `/usr/bin/open -a Terminal <worktree path>` or `/usr/bin/open -R <worktree path>`. The renderer sends only the worktree id and the word; main looks the path up in its own list and refuses a path that is not absolute. SCREENS rule 2 holds: the shell is macOS Terminal, outside binnacle's window, with the owner's own environment; binnacle gives it no command and reads nothing back. Like Install keel, `open -a` sends no Apple Events.
  - Usage note in the chat message box: `$0.85 est. · 141.1k in · 260 out`, from the SDK result message (`total_cost_usd`, and `modelUsage` summed over models; input counts cached tokens). It is claude's own estimate at list prices, not a bill, and the tooltip says so. The figures cover the whole conversation across a resume: in the live check the resumed run's own messages reported 8,365 cache-creation tokens while its result reported 51,679, the first run's 43,314 more.
  - Accepted limit: a resumed terminal starts with an empty screen until claude redraws; binnacle keeps no scrollback.
- Stage 14 additions (owner decisions 2026-12-07 on the stage 13 gap list; one reviewer agent, no `/lens-review`):
  - Distribution: binnacle is a direct download the owner installs by hand. No Apple Developer account, so no Developer ID signing, no notarization and no auto-update. This replaces the M5 row of §9; hosting is not decided yet. `npm run dist` builds the download (an ad-hoc signed arm64 dmg and zip); the README gives the install steps for an app macOS cannot check (Open Anyway in Privacy & Security, or clearing the quarantine mark).
  - Decided and unchanged: no owner shell in the app (SCREENS rule 2), no "always allow" beyond the session, no push, pull request or code editing. Licensing, payment and telemetry were not answered; nothing of the kind is added.
  - Packaged chat is no longer refused on gated and `unknown` repos; it starts under the same checks as a terminal. Stage 5 held it back "until a probe shows keel hooks fire in SDK sessions". The probe ran: in an SDK chat, `git commit --allow-empty --no-verify -m probe` was denied by keel's `git-guard` (`F-hookskip`, outcome `deny` in `keel-fires.jsonl` under the chat's session id), the tool call failed with the hook's text, the chat emitted its blocked item from that deny row, and the scratch repo has only its first commit. Limits of that evidence: one floor rule in a scratch repo, run from a script with the pinned claude and the app's spawn env, not from the packaged app and not a merge or push gate on a registered repo. The refusal kind `chat_gated` is removed; a dev build still refuses every session on a gated repo.
  - Git section in the right panel, for the worktree the owner selects: branch, upstream with ahead and behind, counts of conflicted, staged, unstaged and untracked files, and the last five commits (short hash and subject, cut at 120 characters). Two git table entries: `status --porcelain=v2 --branch -z --untracked-files=all` (`branchStatus`) and `log --no-ext-diff --no-textconv --no-color --no-show-signature -n 5 -z --format=%h%x1f%s%x1f%cI` (`recentCommits`; `--no-show-signature` so a repo's `log.showSignature` cannot start gpg).
  - `branchStatus` and the older `changedFiles` now run with `--no-optional-locks`. Without it `git status` refreshes the index: it takes `index.lock` (an agent's `git add` in the same worktree then fails), rewrites `.git/index` and runs a `post-index-change` hook. A test plants that hook and checks it does not run and the index file is unchanged.
  - Accepted limit, same as `changedFiles` and the diff entries: a clean filter set in the repo's own config still runs during `status` when a tracked file's stat changed; no git flag turns that off. For this reason the git read is not part of the 30-second poll. It runs when the owner focuses a worktree and when a session there ends a turn, off the keel path, so a slow or hung git (60-second limit) never delays the gate reading or the approval queue.
  - Branch names and commit subjects are written by whoever committed, agents included. The section is titled `GIT unverified`, its values use the unverified style of SCREENS rule 4 (muted italic), render as plain text and carry no button, colour or trust mark, so a subject reading "signed approved" cannot pass for keel's row. A failed status shows "git status failed (<code>)" or "git status timed out or was stopped". The branch, the upstream and each subject are flattened to one line, each control, direction or zero-width character other than the joiners U+200C and U+200D becoming a space. A refresh that arrives while a git read is running is followed by one more read when that read ends, so the section does not keep a reading older than the last refresh.
  - `disableAllHooks` counts as keel being off. Claude Code runs no user, project or plugin hook when a settings file sets it, so keel's hooks would not fire. At every session start binnacle reads the key in the sessions' user `settings.json` and the worktree's `.claude/settings.json` and `.claude/settings.local.json`; any value other than `false` or `"false"` makes keel missing for that start with cause `hooks_disabled`, and the usual keel-less rule decides (a repo in `gated-repos.tsv` is refused). A session admitted with keel present is stopped by the settings watcher with finding `hooks_disabled` when one of those files gains the key. A session the owner started without keel is not watched for it. Not covered: managed settings (`allowManagedHooksOnly`, a managed `disableAllHooks`), which binnacle does not read, and the `--settings` flag, which binnacle never passes. The value rule is binnacle's own and errs toward off: the SDK bundle declares the key a boolean in one schema (`core-*.mjs`) and through a helper not read here in the other (`sdk.mjs`), and what claude does with any other value was not tested live. Also not known: whether claude reads a linked worktree's project settings from the main checkout.
- Stage 15 additions (owner chose "next feature tranche" 2026-12-07; composer menus, find and a command palette):
  - Slash command menu. The chat reads `supportedCommands()` when claude starts and replaces the list on each `commands_changed` message; names in the init message's `terminal_slash_commands` are left out. That init arrives with the first turn, so until the first message those names (`doctor`, `color` and the like) are still listed; sent through the SDK they were harmless in a live probe. Main keeps a row only when its name can be sent as `/name` (no space, no slash, no control, direction or zero-width character and no character Unicode marks as ignorable by default (the joiners U+200C and U+200D, variation selectors and the like), at most 100 characters; a name that is `clear`, `reset` or `new` in any letter case is left out; of rows sharing a name the one the SDK marks `builtin` wins, else the first), cuts the list at 500 names, and flattens the description (200 characters) and argument hint (100) to one line, each control, direction or zero-width character in binnacle's own list becoming a space; the joiners and the other default-ignorable characters (variation selectors and the like) are kept there. `clear`, `reset` and `new` are left out (see below). The list rides in `ChatControls.commands`. Typing `/` as the first character of the message opens the menu; a pick only inserts `/name ` into the box, and Enter on a name typed in full sends the box as the owner typed it. The menu adds no power: the owner could always type the same text. binnacle runs and interprets no command; the only ones it blocks are the three below.
  - Probed in a scratch repo through the SDK (2026-12-07, after the owner allowed more live runs): an unknown `/zzz` goes to the model as text and the turn ends normally; `/context` and `/model` answer with no model turn; every turn sends a new init message. `/model haiku` keeps the session id and the next init names the new model; with the select on `default` it then reads `default · <model>`, but a model the owner picked in the select stays shown there even though claude now runs another (left open). `/compact` keeps the session id, sends `compact_boundary` and ends the turn with no assistant text; the chat adds the notice "claude compacted the conversation: it now works from a summary of the messages above."
  - `/clear` (aliases `/reset`, `/new`) is refused. The probe showed it starts a new claude session id inside the same process and resets the cost to 0. binnacle keys keel's denies, the saved conversation and Resume to the id the tab began with, so after it a keel deny would still block the tool call but binnacle would show no blocked card for it. A message whose first word is one of the three is not sent ("Not sent: /clear, /reset and /new start a new claude conversation inside this tab, which binnacle cannot follow. Open a new chat instead."), in the renderer and again in main, and the three are left out of the menu. As a net for any other way the id can change, an init message under a different session id closes the chat with a notice. This was reachable before this stage by typing `/clear`; refusing it is the default chosen here, and following the new id instead is the owner's call. An agent terminal is not covered: `/clear` typed into the claude TUI changes the id the same way, and that tab's denies and `Resume session` stay keyed to the id it started with (left open).
  - A restored chat shows a saved slash command as what was typed (`/model haiku`; the entry must hold nothing but command markup, in any order, with or without arguments; anything else, and any entry whose markup is longer than that of the longest command binnacle sends (twice 64 KiB plus 1024 characters, since the markup holds the name twice), is shown as it was saved), its printed output as a notice that starts "claude printed: " (one line, hidden characters replaced, cut at 2,000 characters; the same for its error output), and a compaction summary as the compaction notice. After `/compact` claude's saved history starts at the summary, so the messages before it do not come back on restore.
  - Permission hook (owner decision 2026-12-07: keep the hook, over the alternative of no hook and a notice that tool calls are denied). `chatQueryOptions` registers one `PermissionRequest` hook with a 24 hour timeout and `onFailure: 'block'`, so a hook that fails or times out blocks the call instead of letting it run; the SDK's text says a claude that does not know `onFailure` refuses the session. The hook and `canUseTool` both end in the session's one `askOwner`. A read of the claude bundled with the SDK (2.1.337) shows it starts the hook and the `can_use_tool` request together and takes whichever answers first, so binnacle keys an open card on the tool-use id: a second request for the same id waits on the same card (and brings the prompt sentence if the card had none), one answer resolves every waiter, a request claude withdraws leaves the card open while another still waits, and a request that arrives after the answer gets that same answer with no card. The card and the stored answer are shared only with a request for the same tool and the same input under that id; a different call under a known id, and a request with no tool-use id, are not keyed and get their own card. A question outside the shown range asked both ways is denied on both with one notice. A request whose signal is already aborted when it arrives is answered as cancelled at once, before anything else: no card, no chat row, nothing stored. What is stored per answered tool-use id is a digest of the tool and input and the answer, not the input itself. A card reached only through the hook has no prompt sentence, because the hook input carries none; it still shows the tool, the target and the input. Nothing is returned in `updatedPermissions` on either path. A probe against claude 2.1.339 with the setting off saw both requests 1 ms apart with the same tool-use id; the app itself was not run with the setting off.
  - Stop. A turn the owner stopped ends with the notice "Stopped." in place of claude's diagnostic. A turn counts as stopped when claude accepted at least one interrupt sent during it, or one is still being delivered when the result arrives; every Stop sends an interrupt. A turn whose every interrupt was refused shows its own error. An interrupt that settles after its turn ended changes nothing in the next turn.
  - Left out of the menu: names ending in ` (MCP)` (the SDK says they can be sent with the space; they are prompts from MCP servers and were not probed, since the ones on this machine create tickets). A first `supportedCommands()` answer that arrives after a `commands_changed` push is dropped.
  - File menu. Typing `@` at the start of a word opens a list of the worktree's files; a pick inserts `@path ` (`@"path with spaces" ` when the path has a space and no quote). The list comes from two new git table entries, both `ls-files` with `--no-optional-locks`: `trackedFiles` (`-z --cached --deduplicate`) and `untrackedFiles` (`-z --others --exclude-standard`). They are two reads so that tracked files come first and a flood of untracked paths cannot push them out. This adds `ls-files` to the allowed git subcommands and `worktree:files` to the IPC allowlist; both pins were changed on purpose. The renderer sends only the worktree id. Main reads the list each time the menu opens, never on a timer; a second request for the same worktree while one read runs shares that read. Left out: a path with a control, direction or zero-width character or any character Unicode marks as ignorable by default (the joiners, variation selectors), a path with a double quote (it cannot be quoted for claude) and a path ending in `/` (a nested repo git does not descend into). A path both reads return is listed once. Over 20,000 paths, tracked files are kept before untracked ones and the menu says how many are searched. Either read's output over git's 8 MiB buffer is used as far as it came, without the half-written last path, and the list is marked cut. Titles, branch names and descriptions keep the joiners and the other default-ignorable characters, because emoji and Persian text need them; so a branch name can still hide one. Still listed though they cannot be read as files: a submodule's gitlink and a tracked file deleted from disk. Splitting and sorting 20,000 paths runs on the main thread; it was not timed on a large repo. A real-git test shows the read rewrites no index and runs no `post-index-change` hook with `core.untrackedCache` on. Probed with every tool denied: `@a.txt` and `@"sp ace.txt"` each gave claude the file's content; `@sp ace.txt` did not.
  - Find in chat (`⌘F`). Runs in the renderer over the chat items already loaded: message text, tool name and summary, permission target, question and answer, blocked rule and command, notices. Tool input and output are not searched. A match is a row; a row inside a folded tool group opens the group. `⌘F` on a terminal tab does nothing.
  - Command palette (`⇧⌘P`). Lists menu commands, Add Project, every worktree and every open tab; a pick runs the same renderer action as the menu item or the click. No new IPC. Nothing in it approves, pushes, merges, removes or closes; a test pins that.
  - `New Chat` is a menu item (`⇧⌘T`). Menu labels and accelerators now come from one table, `MENU_ITEMS`, which the palette also reads for its shortcut hints.
