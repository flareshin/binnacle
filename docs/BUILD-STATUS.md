# Overnight build status (2026-12-07)

Owner asleep; decisions go to Fable (logged below). Branches stack locally; nothing is pushed or merged.

| Stage | Branch | State | Tests | Review |
|---|---|---|---|---|
| 0 docs | docs/screens-v2 | done (c5ea14a + DESIGN §10) | — | PASS 93 |
| 1 skeleton, PTY, package | app/s1-skeleton | done after resume: packaged smoke ran a real `claude --session-id` terminal, no survivors after quit ([log](build-log/s1.md)) | 58 pass (tests-20261207T102705Z-0c9254d8), tsc 0 | |
| 2 projects, worktrees, env scan, cap | app/s2-sessions | done: stage 2 scope plus stage 1 review fixes 1–8 and hardening; packaged smoke stopped a session 47 ms after a forbidden env appeared, removed the clean worktree, kept the project across relaunch, no ps leftovers ([log](build-log/s2.md)) | 127 pass (tests-20261207T111150Z-56cf488e), tsc 0 | |
| 3 gate panel, queue, dialog, hook probe | app/s3-gate | done except the hook probe: GateProvider over `keel evidence check/show`, gate panel by tier, badges, approval queue, Close-only native dialog; stage 2 review fixes F2, 2–7 and four LOW items (command check reverted); packaged smoke read the real ungated `check` for the scratch repo, spawned a terminal at its fitted size, closed sessions 500 ms after quit with no ps leftovers ([log](build-log/s3.md)) | 170 pass (tests-20261207T115327Z-514d78cd), tsc 0 | |
| 4 diff, notifications | app/s4-diff | done: read-only diff drawer against the integration base, waiting and verdict notices with banner fallback, memory chip and popover, shortcuts and focus ring, rails below 1100 and 900 px, theme toggle, app menu with no approve/push/merge; stage 3 review fixes 1–8; packaged smoke showed the uncommitted line and `binary file changed`, took the notification path, captured 1000 and 850 px, no ps leftovers ([log](build-log/s4.md)) | 217 pass (tests-20261207T122339Z-2966da82), tsc 0 | |
| 5 chat (Agent SDK) | app/s5-chat | pending | | |

## Fable decisions
- F1 (build plan): usable checklist in order 1–11, reuse viewModel/layout only, chat via SDK `query()` last, PTY waiting state estimated and labeled, all 14 SCREENS draft items accepted into DESIGN §10, stop risks: hooks under Finder PATH, node-pty build, asar unpack, fuses read-back.
- F2 (stage 2 review, HIGH): spawns always set `KEEL_DATA_DIR`/`KEEL_OVERLAY_DIR` (non-empty absolute login-shell value, else `<home>/.claude` and `<home>/git/keel-overlay`, never from `CLAUDE_CONFIG_DIR`; default at spawn only). The settings env scan is an exact, case-sensitive allowlist of ten names; anything else, HOME included, refuses or stops naming the variable and file. `CLAUDE_CODE_PLUGIN_DIRS` is user-file only and pinned to the owner-confirmed value. Policy in DESIGN §10.
- Coordinator (stage 2 review): SSH_AUTH_SOCK is not passed for now; the limitation is in the stage 3 log.
- Coordinator (stage 2): drop the scratchpad git-function experiment and cover it with node:test real-git tests; git table entries approved (fetch, rev-parse, status, worktree list, worktree add/remove without force), every entry pinned; note binnacle is ungated (`gated:false`).
