<h1 align="center">
  <img src="docs/images/icon.png" alt="binnacle icon: a lowercase b with a compass needle in its bowl" width="112" /><br />
  binnacle
</h1>

<p align="center">
  <img src="https://img.shields.io/badge/license-Apache--2.0-38BDF8?style=flat" alt="License: Apache 2.0" />
  <img src="https://img.shields.io/badge/macOS-Apple%20silicon-A9B4C2?style=flat&logo=apple&logoColor=white" alt="Platform: macOS on Apple silicon" />
  <img src="https://img.shields.io/badge/version-0.1.0%20pre--release-F59E0B?style=flat" alt="Version 0.1.0, pre-release" />
</p>

<h3 align="center">Run Claude Code sessions in parallel, with the gate in view.</h3>

<p align="center">
  binnacle is a desktop agent development environment (ADE) for macOS. It runs several Claude Code sessions side by side, each in its own git worktree, and shows next to each one what <a href="https://github.com/flareshin/keel">keel</a> knows about it: whether it can ship, why not, which review chains passed and which wait for the owner's approval.
</p>

<p align="center">
  <a href="#getting-started"><b>Getting started</b></a> &nbsp;·&nbsp; <a href="#features">Features</a> &nbsp;·&nbsp; <a href="#safety-and-trust-model">Safety model</a> &nbsp;·&nbsp; <a href="#documentation">Documentation</a>
</p>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-workspace-light.png">
  <img src="docs/images/hero-workspace.png" alt="binnacle workspace: projects and worktrees on the left, a chat session with a blocked card and a permission request in the centre, the gate panel on the right, the diff drawer below">
</picture>

<p align="center"><sub>The screenshots on this page show the real renderer filled with sample data by <code>scripts/showcase</code>. No live session is in them.</sub></p>

## Why binnacle

Other agent workspaces show what an agent is doing. binnacle also shows what it is allowed to do next. On a ship the binnacle is the stand that holds the compass beside the helm; here it holds the readings from keel beside each session.

- **The gate sits next to the work.** Risk, review verdict, tests and the reasons a branch is not ready are on screen while the session runs.
- **Reading is all it does with the gate.** binnacle never runs `push`, `merge` or `keel approve`. The owner types those in a terminal.
- **Passed review is not owner approval.** The two never look alike, and gate data carries no success green and no check mark.

## Features

<table>
<tr>
<td width="42%" valign="middle">

### Gate panel and approval queue

A gate panel per worktree, read from `keel evidence check` and `keel evidence show`: risk, review verdict, chain, tests, the reasons a branch is not ready and the recent denies.

The approval queue lists passed review chains that wait for the owner. binnacle shows the chain and opens a Close-only dialog with the `keel approve` command; the owner types it in a terminal.

</td>
<td width="58%" align="center">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/feature-gate-light.png">
  <img src="docs/images/feature-gate.png" alt="The gate panel for one worktree: risk, review verdict, chain, tests, why the branch is not ready and the recent denies" width="300">
</picture>
</td>
</tr>
<tr>
<td width="42%" valign="middle">

### Terminal or chat, with the diff below

A session is either an agent terminal (a real PTY running `claude`) or a chat built on the Claude Agent SDK.

A read-only diff drawer against the integration base sits next to the session that produced it.

</td>
<td width="58%">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/feature-session-light.png">
  <img src="docs/images/feature-session.png" alt="An agent terminal session above the diff drawer with one file expanded" width="100%">
</picture>
</td>
</tr>
<tr>
<td width="42%" valign="middle">

### Cards that say what happened

When a keel hook denies a tool call, a blocked card shows the guard, the rule and the command, and has no buttons.

A permission request offers Allow once, Allow for this session and Deny. There is no "Always allow".

</td>
<td width="58%">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/feature-cards-light.png">
  <img src="docs/images/feature-cards.png" alt="Chat cards: a blocked card with a striped header and no buttons, a permission request with three equal buttons, and a question card with answer chips" width="100%">
</picture>
</td>
</tr>
</table>

And also:

- **Worktrees first.** Projects, their worktrees and one or more sessions per worktree.
- **Chat controls.** A chat has model and effort selects, pasted images and long tool runs folded into one line.
- **Sessions survive a relaunch.** Open tabs come back read-only with the chat history claude saved; `Resume` continues the same conversation, and only when you press it.
- **Keyboard first.** `/` lists claude's slash commands and `@` the worktree's files in the message box, `⌘F` finds text in a chat, and `⇧⌘P` opens a command palette for commands, worktrees and tabs.
- **Open in Terminal and Show in Finder** for the selected worktree, and a usage note per chat (claude's own cost estimate and token counts).
- **Git state under the gate panel.** The worktree's git state: branch, upstream, changed-file counts and the last commits, also for repos keel does not gate.
- **Notices** when a session waits for input or a review verdict lands, with an in-app banner when a system notification cannot be shown.
- **Dark and light themes**, resizable side panes, and rails below 1100 px and 900 px of window width.

## Safety and trust model

binnacle shows gate state. It never runs `push`, `merge` or `keel approve`, never writes keel evidence, and its own process never edits settings or hooks. The optional Install keel button opens Terminal.app and runs the bundled install script, which installs the keel plugin and links its hooks.

- **A blocked card has no buttons.** When a keel hook denies a tool call the card shows the guard, the rule and the command. Nothing in the app can override it.
- **A permission request offers Allow once, Allow for this session and Deny**, drawn as three equal buttons. There is no "Always allow".
- **Cards differ by shape as well as colour**, so they stay distinct in grayscale: border weight, glyph and header pattern.
- **Three trust tiers.** A signed owner approval is a neutral outline with a key glyph. Other keel verdicts are plain pills: rose, amber or gray where they need attention, a neutral outline or plain text otherwise. Values that only a session reported are italic, muted and tagged `unverified`.
- **No success green and no check mark on gate data.** "Passed review" is not "approved by the owner", and the UI does not let one look like the other.
- **Two separate marks per worktree.** The activity mark says a session is working or waiting for input; the gate badge says what keel knows. They never share a word, a colour or a shape.
- **Sessions start in a fixed environment.** Settings files are scanned against an allowlist of environment variables; a session is refused or stopped when a forbidden one appears.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/gate-and-approval-light.png">
  <img src="docs/images/gate-and-approval.png" alt="The gate panel and the approval queue at a narrower window width">
</picture>

keel is optional. Without it every repository runs with the badge `ungated (keel not installed)`, and a setup sheet offers the install steps. A repository listed in keel's registry gets no session until keel is present.

## Requirements

- macOS on Apple silicon (the package target is arm64).
- Node.js 24 or later (the tests run TypeScript files directly).
- The `claude` CLI, signed in.
- Optional: [keel](https://github.com/flareshin/keel) for gates, review chains and approvals.

## Install from a download

binnacle is a direct download. It is ad-hoc signed and not notarized (there is no Apple Developer account behind it), so macOS asks before the first launch.

1. Open `binnacle-<version>-arm64.dmg` and drag binnacle to Applications.
2. Open binnacle once. macOS says it cannot check the app; close that message.
3. Open System Settings, Privacy & Security, scroll to the message about binnacle and choose Open Anyway. This is needed once.

In place of steps 2 and 3 you can clear the download mark yourself:

```bash
xattr -dr com.apple.quarantine /Applications/binnacle.app
```

binnacle updates itself once it is in the Applications folder: it checks the releases for a newer version, verifies it against the project's release key, downloads it in the background and offers **Restart to Update**. Settings has a switch for the automatic check, and the app menu has **Check for Updates…**. A build made without a release key does not check. Your projects and settings live in `~/Library/Application Support/binnacle` and are kept.

## Build from source

```bash
npm install
```

```bash
npm run dev
```

`npm run dev` builds first, because the window loads the built renderer from `dist/renderer`, not a dev server. Rerun it to see a renderer change.

Other commands:

| Command | What it does |
|---|---|
| `npm run build` | Builds main, preload and renderer into `dist/` |
| `npm run package` | Builds and packages an ad-hoc signed arm64 `.app` directory, with the icon from `build-resources/` |
| `npm run dist` | Builds the download: an ad-hoc signed arm64 `.dmg` and `.zip` in `out/dist/` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | `node --test` over `tests/` |
| `npx electron scripts/showcase/capture.ts --out docs/images` | Re-renders the screenshots on this page from sample data |

## What it does not do

- Edit code (no LSP, debugger or extensions); use your editor.
- Call the GitHub API or open pull requests.
- Start agents with an environment the owner did not fix.

## Status

Pre-release, version 0.1.0. Terminal sessions, the gate panel, the approval queue and the diff drawer ran in packaged smoke tests. Chat ran live turns against claude inside a packaged smoke build: menus, an `@file` turn, compaction, restore and resume, permission cards and Stop. A scripted hands-on pass also drove a packaged build ([docs/HANDS-ON-TESTING.md](docs/HANDS-ON-TESTING.md)); that pass made no tool call. The production download was built, opened from its dmg and started; no chat was driven in it. Stage by stage: [docs/BUILD-STATUS.md](docs/BUILD-STATUS.md).

## Documentation

- [docs/DESIGN.md](docs/DESIGN.md): architecture, trust boundaries and policies
- [docs/SCREENS.md](docs/SCREENS.md): screens and states
- [docs/UI-DESIGN.md](docs/UI-DESIGN.md): visual rules, tokens and card grammar
- [docs/BUILD-STATUS.md](docs/BUILD-STATUS.md): build stages, tests and reviews
- [docs/HANDS-ON-TESTING.md](docs/HANDS-ON-TESTING.md): driving the packaged app from a script, and what that cannot test

## License

Apache License 2.0, see [LICENSE](LICENSE).
