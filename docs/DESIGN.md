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
| Users | A team first, open source later. No personal paths or company data in code or config. |
| Tests | `node:test` files at `tests/**/*.test.ts`. That layout is the only one that keel's `keel test` counts *and* its precheck runs (keel `lib/precheck/select.ts:7`, `lib/precheck/testfile.ts:15`). |

Why Electron:
- **keel can verify it.** Among the candidate stacks, keel verifies only TypeScript end to end: its test-summary recognizer counts node and vitest output but not cargo, go or XCTest, and precheck treats only JS/TS as sources. Rust or Swift would put the security-critical code (the spawn allowlist, the environment, the PTY) where keel cannot look.
- **The memory advantage is doubtful.** tauri-apps/tauri#5889 questions whether Tauri saves memory on macOS at all.
- **WKWebView breaks Korean input.** xterm.js#6284 (open) drops in-place Korean IME edits there, which affects Tauri and Wails alike.
- **The Agent SDK is TypeScript.** It runs in the main process with no sidecar.
- **Orca's memory incidents trace mostly to process lifecycle**, not to Electron: #40261, #10493 and #19768.

## 3. Scope

In the MVP:
- projects and worktrees;
- several sessions per worktree;
- session state badges;
- a gate panel and an approval queue;
- a diff against the integration base;
- notifications.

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
- **The renderer reaches main only through a typed preload and an allowlist of IPC calls.** Commands run from a fixed table through `execFile`.

```ts
interface GateProvider {
  status(worktree: string): Promise<GateStatus>;   // ready, risk, reasons
  chains(repo: string): Promise<ReviewChain[]>;    // verdict, approved
  approvalQueue(): Promise<ReviewChain[]>;         // from `show`: PASS, unapproved, auto_merge repos left out
  events(): AsyncIterable<GateEvent>;              // denies, verdicts, test runs
  approveHint(chain: ReviewChain): ApproveHint;    // text for the owner to type; binnacle never runs it
}
```

### 4a. Chat sessions

- **Start.** Use the Agent SDK with `pathToClaudeCodeExecutable` (a pinned path) and `env` (the allowlist). Set `settingSources` explicitly, so keel's plugin hooks load. Spike ④ verifies that on a real plugin install.
- **Fallback.** If hooks do not fire, use `claude -p --input-format stream-json --output-format stream-json` instead. keel already runs `claude -p` with hooks on.
- **Background ceiling.** Set `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` in the allowlisted environment and let binnacle enforce its own timeout. Print mode otherwise stops background tasks 10 minutes after the last turn.
- **Permission cards.** Render permissions from `canUseTool`. A card allows once or for the rest of this session; binnacle never stores "always allow" past the session.
- **Blocked cards.** Hooks run before `canUseTool`, so a keel deny appears as its own "blocked" card.
- **Rendering.** Markdown has no raw HTML. The CSP is `default-src 'self'; img-src 'self' data:`. `setWindowOpenHandler` denies new windows, and external links open only after a confirmation that shows the URL.

## 5. keel integration and security

binnacle never writes keel evidence and never runs push, merge or approve.

### Trust tiers

| Data | Source | Tier |
|---|---|---|
| Push readiness and reasons | `keel evidence check --repo` | keel's judgment. Exit 0 = ready, 1 = not ready, anything else = unknown. `gated:false` is shown as "ungated". |
| Chains and approval | `keel evidence show --repo` | Only `approved` is signed (Touch ID key). Everything else is keel's judgment. |
| Hook denies | `logs/keel-fires.jsonl` | keel's judgment, joined to tabs by `session`. |
| Scores, findings, test counts | `logs/keel-review-scores.jsonl`, `keel-findings.jsonl`, `keel-tests.jsonl` | Unverified. Shown as such and never used for a decision. |

### Approval

- **The renderer is untrusted.** It draws agent content (chat markdown, diffs, agent terminals), so it cannot be trusted.
- **Main shows the approval.** When the owner picks a queue entry, main re-reads `keel evidence show` and opens a native `dialog`, which the renderer cannot draw. The dialog shows:
  - the `keel approve <id>` text;
  - the Touch ID prompt text;
  - the chain's repos, head verdict and evidence id.
- **The owner types the command into their own Terminal.app.** There is no copy button, because an agent can rewrite the clipboard with `pbcopy`. For more certainty, the owner runs `keel evidence show --root <id>` there first.
- **binnacle has no owner terminal of its own.** Push and merge work the same way.
- **Chain ids are re-read from `show` and validated.** They must match `^[A-Za-z0-9._-]{8,64}$`. No agent-chosen string, such as a branch name, goes into the approve text.
- **Touch ID proves presence, not intent.** The prompt text lets the owner tell binnacle's request apart from an agent's.

### Process environment

- **Allowlist.** Sessions and keel CLI calls start with a fixed environment variable allowlist. `NODE_OPTIONS`, `KEEL_*` and `KEEL_TEST_*` are removed. `KEEL_DATA_DIR`, `KEEL_OVERLAY_DIR` and `CLAUDE_CONFIG_DIR` are set explicitly.
- **Login-shell values.** These are read once from the login shell, shown in the UI, and treated as untrusted, because rc files are agent-writable. binnacle warns when they change.
- **Inherited limit (keel DESIGN 5.6a Limits).** A settings `env` block also changes the hooks' environment, and an agent can write its worktree's `.claude/settings.local.json`. binnacle therefore:
  - reads every settings source before each spawn and refuses to start when it sets a removed name;
  - watches those files while a session runs and stops the session when one appears;
  - never restarts a session automatically after a settings change.
  
  keel-side prerequisite: a config-guard `env` check.
- **Pinned paths.** binnacle runs `keel`, `node` and `claude` by pinned path. Hook commands still use the `node` on `PATH`, as keel registers them.
- **Git calls.** Only these subcommands are allowed: `worktree`, `status`, `diff`, `log`, `fetch` and `rev-parse`. Every call passes `-c core.fsmonitor=false`. A post-checkout hook run by `worktree add` is in the bypass class keel already accepts (DESIGN 5.7a).
- **Electron Fuses**, in packaged builds:
  - `RunAsNode`, `EnableNodeOptionsEnvironmentVariable` and `EnableNodeCliInspectArguments` are off;
  - `EnableEmbeddedAsarIntegrityValidation` and `OnlyLoadAppFromAsar` are on.
  
  Unverified until the spike reads them back.
- **Dev builds.** A dev build (`electron .`) runs from an agent-editable checkout with no fuses, so it never hosts sessions on gated repos.
- **Terminal output.** OSC 52 is off in agent PTYs. The clipboard is untrusted, since an agent can also write it with `pbcopy`.
- **macOS permissions.** binnacle requests no TCC permissions.

### keel-side prerequisites (small keel branches)

- A merge-readiness CLI (`check` only judges push).
- The registry's `auto_merge` flag in `show`. Today `show.auto_merge` is a landing record. binnacle also shows registry changes, since the registry is agent-writable.
- A config-guard `env` check.

## 6. Memory and process rules

- **Concurrent sessions.** binnacle caps how many run at once.
- **Process groups.** Each session gets its own process group, killed whole when the session closes or the app quits.
- **Orphans.** binnacle reaps orphans from an earlier run at startup.
- **No daemon.** binnacle runs no daemon and no KeepAlive. A restart has a count cap and backoff, and there is no restart after a settings change.
- **Terminals.** Scrollback is capped, and the resources of hidden terminals are released.
- **Memory budget.** Main samples renderer and own-process memory against a budget, warns, and reloads the renderer when the budget is exceeded.
- **Tests.** PTY, Electron and SDK sit behind interfaces that tests fake, because precheck runs plain node, where an Electron-ABI node-pty may not load (unverified). The real modules are checked by the packaged-build spike and by hand.

## 7. Open questions

- **Do teammates use keel?** If not, binnacle needs a no-gate mode. M5 assumes they have keel, the overlay and `install-approver`.
- **Overlap with the Claude desktop app** (worktree sessions, diff, chat). binnacle does not try to match its chat polish. Its reason to exist is the gate panel, the approval queue, many repos in one view, and the invariants above.

## 8. Milestones

| Stage | Content | Done when |
|---|---|---|
| Prerequisites | Register this repo in the overlay's `gated-repos.tsv` (owner's terminal). keel branches from §5. | Each keel branch passes keel's gate. |
| M0 skeleton + spike | One window, one PTY session, one SDK chat session, the allowlist, the settings `env` scan, the data paths and the Fuses. Measures: ① to ⑦ below. | ①②③ recorded and inside the overturn bounds. ④ passes, or passes after switching to stream-json. ⑤⑥⑦ pass, with ⑥⑦ on the fused packaged build and the fuses read back. |
| M1 parallel sessions | Projects, worktree creation, session tabs, badges, lifecycle, a session cap. | Three sessions run in three worktrees. Closing one leaves no child processes (test). |
| M2 gate panel | `check` and `show`, deny events, the session to tab map, unverified labels, registry-change display. | Panel values equal `keel evidence check/show` output on a real keel worktree (automated comparison). |
| M3 chat sessions | Messages, tool calls, and permission, question and blocked cards. | A stub test renders the cards. Live: a git-guard-denied write shows a blocked card and the same fires line in the panel. |
| M4 approval, diff, notifications | The queue, the native approval dialog, the diff, notifications. | Automated: a fake GateProvider checks the dialog text that main re-read and the queue refresh. Manual: the owner approves once with real Touch ID in Terminal.app; the entry leaves the queue and `show` reports `approved: true`. |
| M5 team release | Signing, notarization, Squirrel.Mac auto-update, a node-pty rebuild per Electron version in CI, install docs. | One teammate installs it and completes the M4 flow. |

M0 spike measures:
1. **Soak.** 8 sessions for 24 h. Sum the Electron processes only, not the `claude` children. Overturn the stack decision above 1.5 GB, or above 50 MB/h growth after warm-up.
2. **Throughput.** Replay 50 MB of recorded output into 8 WebGL terminals. Record p95 frame time and input latency.
3. **Korean input.** Type a Korean greeting (annyeonghaseyo, five syllables) with the macOS 2-Set Korean input source, then Ctrl+C, Esc and Ctrl+J. Overturn if input is lost and cannot be fixed.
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
   - Measure whether a live `env` change reaches hook processes. If it does, the watcher must stop the session before the next tool call. Otherwise work past M1 waits for keel's config-guard `env` check.
7. **Quit.** After quit, no `claude` processes remain.

## 9. Sources

- **Orca** (stablyai/orca): MIT, TypeScript. Its package.json lists electron 45.6.1, node-pty, @xterm/xterm, monaco-editor and react (`gh api`, 2026-12-07). Memory issues #40261, #10493, #19768, #38522 and #45761. #16630 was retracted by its reporter.
- **herdr** (ogulcancelik/herdr): Apache-2.0, Rust.
- **Cursor 3.x** Agents Window: changelog 3.0 and 3.2.
- **keel@fdf275d7:** `docs/DESIGN.md` §5.6, §5.6a, (c), (e), (f), (g); `lib/evidence/testrun.ts`; `lib/precheck/{select,testfile,consumers}.ts`; `hooks/config-guard`.
