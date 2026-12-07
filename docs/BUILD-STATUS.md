# Overnight build status (2026-12-07)

Owner asleep; decisions go to Fable (logged below). Branches stack locally; nothing is pushed or merged.

| Stage | Branch | State | Tests | Review |
|---|---|---|---|---|
| 0 docs | docs/screens-v2 | done (c5ea14a + DESIGN §10) | — | PASS 93 |
| 1 skeleton, PTY, package | app/s1-skeleton | done after resume: packaged smoke ran a real `claude --session-id` terminal, no survivors after quit ([log](build-log/s1.md)) | 58 pass (tests-20261207T102705Z-0c9254d8), tsc 0 | |
| 2 projects, worktrees, env scan, cap | app/s2-sessions | done: stage 2 scope plus stage 1 review fixes 1–8 and hardening; packaged smoke stopped a session 102 ms after a forbidden env appeared, removed the clean worktree, kept the project across relaunch, no ps leftovers ([log](build-log/s2.md)) | 126 pass (tests-20261207T110422Z-b4f5de47), tsc 0 | |
| 3 gate panel, queue, dialog, hook probe | app/s3-gate | pending | | |
| 4 diff, notifications | app/s4-diff | pending | | |
| 5 chat (Agent SDK) | app/s5-chat | pending | | |

## Fable decisions
- F1 (build plan): usable checklist in order 1–11, reuse viewModel/layout only, chat via SDK `query()` last, PTY waiting state estimated and labeled, all 14 SCREENS draft items accepted into DESIGN §10, stop risks: hooks under Finder PATH, node-pty build, asar unpack, fuses read-back.
- Coordinator (stage 2): drop the scratchpad git-function experiment and cover it with node:test real-git tests; git table entries approved (fetch, rev-parse, status, worktree list, worktree add/remove without force), every entry pinned; note binnacle is ungated (`gated:false`).
