<h1 align="center">
  <img src="docs/images/icon.png" alt="binnacle icon: a lowercase b with a compass needle in its bowl" width="112" /><br />
  binnacle
</h1>

<h3 align="center">Run Claude Code and Codex side by side in separate Git worktrees.</h3>

<p align="center">
  <img src="https://img.shields.io/badge/license-Apache--2.0-38BDF8?style=flat" alt="License: Apache 2.0" />
</p>

<p align="center">
  <a href="#build-from-source"><img src="https://img.shields.io/badge/Build_from_source-macOS_on_Apple_silicon-235BCD?style=for-the-badge&amp;logo=apple&amp;logoColor=white" alt="Build binnacle from source for macOS on Apple silicon" /></a><br />
  <sub>v0.1.0 · Apple silicon only · No published download yet · <a href="#first-launch">First launch</a> · <a href="CHANGELOG.md">Changelog</a></sub>
</p>

<p align="center">
  binnacle is a desktop agent development environment (ADE) for macOS: an app for running several Claude Code tasks on one repository at the same time. Each task gets its own copy of the repository (a git worktree) on its own branch, so tasks do not overwrite each other, and you see each task's diff and which one is waiting for you. With <a href="https://github.com/flareshin/keel">keel</a> installed, for a repository keel gates it also shows, next to each task, whether its branch passed review and whether you have approved it.
</p>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-workspace-light.png">
  <img src="docs/images/hero-workspace.png" alt="binnacle workspace: projects and worktrees with gate badges on the left, a chat session with a blocked card and a permission request in the centre, the gate panel on the right, the diff drawer below">
</picture>

<p align="center"><sub>Every screenshot on this page is the real renderer filled with sample data by <code>scripts/showcase</code>. No live session is in them.</sub></p>

**In short**

- **One folder and one branch per task.** Several Claude Code sessions work on the same repository, each in its own folder, so they do not overwrite each other's files.
- **You see who needs you.** The session that stopped to ask, or finished while you were elsewhere, is marked, and `⌘J` takes you to it.
- **Each worktree's diff sits under its sessions.**
- **keel is optional.** Without it the three points above work the same and each repository reads `ungated (keel not installed)` (one exception: a repository that keel's registry lists gets no session while keel is missing). With it, a branch of a repository keel gates also shows its review and your approval.

How this differs from terminal tabs: [Compared with `claude` in terminal tabs](#compared-with-claude-in-terminal-tabs). What the dots and badges in the screenshots mean: [Reading the marks](#reading-the-marks).

## Contents

- [Why binnacle](#why-binnacle)
- [Screens](#screens)
- [Install](#install)
- [Your first task](#your-first-task)
- [Updating](#updating)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Security and privacy](#security-and-privacy)
- [Limits and non-goals](#limits-and-non-goals)
- [Build from source](#build-from-source)
- [FAQ](#faq)
- [License and third-party notices](#license-and-third-party-notices)

## Why binnacle

### Compared with `claude` in terminal tabs

You can already run several `claude` at once in terminal tabs. binnacle runs the `claude` you have installed (it looks in the folders listed under [Requirements](#requirements)), with the sign-in that `claude` uses (normally the account from `/login`; an `ANTHROPIC_API_KEY` exported in your shell is not passed on), and adds what the tabs leave to you:

| With terminal tabs | With binnacle |
|---|---|
| Two sessions in one folder edit the same files. You make a worktree for each task by hand or start each one with `claude --worktree`. | A form makes the worktree and its branch; each task works in its own folder. |
| You look through the tabs to find the one that stopped to ask something. | A mark on the tab, on its worktree row and, when the project is collapsed, on the project says which session waits for you or finished while you were elsewhere. `⌘J` goes to the next one, and a notification names the worktree. |
| You run `git diff` to see what a task changed. | The diff of the task's changes since it left its base branch sits under the session (for a worktree made outside binnacle, against origin's default branch, or local `main` or `master` when there is no remote). Selected lines go into the chat box as a note. |
| A permission prompt is a line in the terminal. | In a Chat tab it is a card that shows the edit or the command, with Allow once, Allow for this session and Deny. |
| After a restart you find each conversation again with `claude --resume`. | Open Chat and Agent Terminal tabs come back after a relaunch, read-only, and continue when you press `Resume chat` or `Resume session`. A Shell tab is not reopened. |

Words this page uses:

- **Worktree**: a second folder of the same repository on its own branch, made by `git worktree`. Commits made there are ordinary commits on that branch.
- **keel**: a separate, optional tool whose hooks inside claude refuse an agent's push until a review passed and tests ran, and its merge until you also approved it (a repository can drop the approval, or require it for pushes too). binnacle only shows what keel recorded.
- **Gate**: keel's answer for one branch: may it be pushed, and if not, why. **Ungated** means keel does not check that repository's pushes and merges: keel is not installed, its hook links drifted, or the repository is not in keel's registry. Worktrees, sessions and the diff work as usual, except that while keel is not installed or its hook links drifted, a repository listed in keel's registry gets no session, and neither does any repository when that registry or the repository's origin cannot be read.
- **Owner**: you, the person at the keyboard, as opposed to the agent.

### What binnacle adds to other agent workspaces

Other agent workspaces show what an agent is doing. binnacle also shows what it is allowed to do next. On a ship the binnacle is the stand that holds the compass beside the helm; here it holds the readings from keel beside each session.

| | |
|---|---|
| **A worktree per task** | Projects hold worktrees, and worktrees hold sessions. Create a worktree from a base branch in a form; it goes in a sibling folder `<repo>-<branch>`. A worktree with uncommitted changes cannot be removed, because binnacle never forces git. |
| **Terminal and chat, side by side** | A session is an agent terminal (a real PTY running `claude` directly), a chat built on the Claude Agent SDK, or a shell tab (your login shell in the worktree folder, for your own commands). Several run at once, each with its own state: working, waiting for input, ended or error (a shell tab is just open or ended). A chat can read the recent output of the shell tabs in its worktree, with your permission each time; it cannot type into them. |
| **Every worktree by what comes next** | `⇧⌘O` opens the overview: which worktrees need you and for what, which ones keel's review sent back, which are not through the gate yet, and which keel says are ready to push. Each row shows Review, Approval and Push check as keel reads them, and leads to the card, the approval window or the worktree. |
| **The gate where you work** | A gate panel per worktree, read from `keel evidence check` and `keel evidence show`: risk, review verdict, chain, tests, the reasons a branch is not ready and the recent denies. When a keel hook denies a tool call, the chat shows a blocked card with the guard, the rule and the command, and no buttons. |
| **Approval an agent cannot press** | The approval queue lists passed review chains that wait for you. Picking one opens an owner window that binnacle's main process draws and the app page cannot reach; it shows the `keel approve <id>` command, with only a Close button. You type the command yourself in Terminal.app. |
| **Delivery and diff** | The Delivery tab shows where the worktree's work stands (Tests, Review, Approval, Push check), what needs you, its sessions, and the active chat's plan and subagents. A read-only diff drawer against the integration base sits under the session that produced it. |

Passed review is not owner approval, and the two never look alike: gate data carries no success green and no check mark. binnacle reads keel; it never runs `push`, `merge` or `keel approve`, never writes keel evidence, and its own process never edits settings or hooks.

- **Three trust levels.** An owner approval (shown as `approval recorded`, or `no approval recorded` when there is none) is a neutral outline with a key glyph. Other keel verdicts are plain pills: rose, amber or gray where they need attention, plain text otherwise. Values that only a session or a commit reported are italic, muted and tagged `unverified`.
- **Shape as well as colour.** Blocked cards, permission cards and question cards differ by border weight, glyph and header pattern, so they stay distinct in grayscale.
- **Two marks per worktree.** The activity mark says a session is working or waiting for input; the gate badge says what keel knows. They never share a word, a colour or a shape.

Also in the box:

- **Chat controls.** Model and effort selects, pasted images, and three or more tool calls in a row folded into one line.
- **Composer menus.** `/` lists claude's slash commands and `@` lists the worktree's files. A pick only edits the message box.
- **Sessions survive a relaunch.** Open Chat and Agent Terminal tabs come back read-only with the chat history claude saved. `Resume` continues the same conversation, and only when you press it, so a relaunch never spends tokens.
- **Find and palette.** `⌘F` finds text in a chat; `⇧⌘P` opens a command palette for commands, worktrees and tabs, with archive for the selected worktree, listing first the sessions that need you and why.
- **Which session needs you.** A tab whose turn finished, raised a card, or ended or was refused while you were elsewhere shows `◆` (unseen) until you look at it, on the tab, its worktree row and a collapsed project. `⌘J` goes to the next session needing you: open cards first, then unseen sessions, then refused ones. Notifications say `needs your decision` or `finished a turn`.
- **Open in Terminal and Show in Finder** for the selected worktree, plus **Open in Visual Studio Code, Cursor or Xcode** once you pick one in Settings, and a usage note per chat (claude's own cost estimate and token counts, not a bill, and how full its context window is).
- **Archive a worktree** you are done with: it leaves the sidebar rows (a `N archived` line under the project brings them back with `Show`, and `Unarchive` undoes it). Nothing is deleted: git, the folder, the branch and the approval queue stay as they were. A worktree with an open tab offers no archive button. Starting a tab in an archived worktree unarchives it (so does a saved tab restored at launch), and closing the tab does not archive it again. Archiving follows the folder path, so `git worktree move` brings the row back unarchived and removing a project forgets its archived worktrees; adding an archived worktree's folder with Add project says `Already added` and selects the project folder.
- **Artifacts tab** in the side panel: the new or changed reports, text files and images of the selected worktree, read in place. Markdown is drawn without HTML, links or remote images; HTML and SVG are shown as a picture drawn with scripts off and every request refused, with their source one click away.
- **Git state** for the selected worktree: branch, upstream, changed-file counts and the last five commits, also for repositories keel does not gate. It is marked unverified, since anyone who commits writes it.
- **Notices** when a session waits for input or a review verdict lands. While binnacle is not in front it is a macOS notification; while you are in another tab or worktree of binnacle it is a banner in the window, with the system alert sound for a chat (Settings can switch the sound off). The session you are looking at never notifies. A banner also stands in when a system notification cannot be shown.
- **Dark and light themes**, resizable side panes, and rails below 1100 px and 900 px of window width.

keel is optional. Without it every repository runs with the badge `ungated (keel not installed)`, and a setup sheet offers the install steps. A repository listed in keel's registry gets no session until keel is present.

## Screens

| | |
|---|---|
| <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/feature-overview-light.png"><img src="docs/images/feature-overview.png" alt="The overview with search and filters for worktrees grouped as Needs you, Sent back by review, Not through the gate yet, Ready to push and Not checked by keel, each with its review, approval and push check" width="420"></picture> | **Overview.** Search by project or worktree and filter by what comes next. The gate steps are keel's reading; nothing is allowed, approved or pushed from here. |
| <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/feature-gate-light.png"><img src="docs/images/feature-gate.png" alt="The gate panel for one worktree: risk, approval state, review verdict, chain, tests, an unverified score, why the branch is not ready and the recent denies" width="300"></picture> | **Gate panel.** A recorded approval, keel's judgment and unverified values each look different; the score carries the word `unverified`. |
| <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/feature-artifacts-light.png"><img src="docs/images/feature-artifacts.png" alt="The Artifacts tab showing a markdown review report from the worktree, under its path, the unverified note and its type, size and date" width="300"></picture> | **Artifacts tab.** A report the agent wrote, read beside the session. It is marked unverified, and its markdown is drawn without HTML, links or images. |
| <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/feature-session-light.png"><img src="docs/images/feature-session.png" alt="An agent terminal session above the diff drawer with one file expanded" width="420"></picture> | **Agent terminal over the diff.** The real `claude` CLI in a terminal tab, with the read-only diff against `origin/main` below it. |
| <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/feature-cards-light.png"><img src="docs/images/feature-cards.png" alt="Chat cards: tool calls, a blocked card with a striped header and no buttons, a permission request with three equal buttons, and a question card with answer chips" width="420"></picture> | **Cards that say what happened.** A blocked card has no buttons. A permission request offers Allow once, Allow for this session and Deny. There is no "Always allow". |
| <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/gate-and-approval-light.png"><img src="docs/images/gate-and-approval.png" alt="The workspace at a narrower window width: the approval queue at the bottom of the sidebar and the gate panel on the right" width="420"></picture> | **Approval queue.** "Needs your approval in Terminal.app" lists chains by repo and id. A row opens the owner window; it never starts anything. |

### Reading the marks

Session marks. A tab shows its own state. A worktree row shows one mark for all its sessions (`●` first, then `▲`, then `◌`), so `○` and `■` appear on tabs only. `◆` sits beside the state mark, on a tab, its worktree row and a collapsed project.

| Mark | Meaning |
|---|---|
| `●` | Waiting for your input |
| `◌` | Working |
| `○` | Open (a Shell tab; binnacle does not read its work) |
| `■` | Ended |
| `▲` | Failed, or refused at start; hover for the reason |
| `◆` | Unseen: something happened here while you were looking elsewhere |

Gate badges, under a worktree's name (an `ungated` badge that every worktree of a project shares is shown once, on the project row). They say what keel knows about the branch, never what a session is doing:

| Badge | Meaning |
|---|---|
| `ungated` | The repository is not in keel's registry, so keel does not check its pushes and merges. With `(keel not installed)` or `(keel link drift)`: nothing checks them on this Mac |
| `not ready` | keel says the branch is not ready to push; the Gate tab lists why |
| `NEEDS_FIXES` | The latest review asks for fixes |
| `needs approval` | The review passed and you have not approved it yet |
| `approval recorded` | keel reports an approval for this chain |
| `push-ready*` | keel says the branch is ready to push |
| `unknown` | keel could not be read for this worktree |

A `*` marks a value keel cannot fully vouch for yet; hover it for the reason (for example, keel checks push readiness, not merge readiness). Italic text tagged `unverified` comes from what an agent or a commit could have written (scores, counts, git state, plans); binnacle shows it and never relies on it.

In the title bar: once a Chat has started, `claude: max` names the plan of the account it runs under (with an API key or a cloud provider it names that instead). Amber chips appear only when something needs a look: `data ! …` when the folders from your login shell could not be read or changed, and a figure in MB when binnacle's own memory nears its budget. **Settings → Diagnostics** always lists both.

With keel, a branch goes through these steps. The Delivery tab's Stages rows (Tests, Review, Approval, Push check) show where it stands, and the Gate tab shows the details:

1. **Tests** ran and keel recorded the run.
2. **Review**: a separate agent reviews the change and gives `PASS` or `NEEDS_FIXES`. A review and its re-reviews form a **review chain**, named by an id such as `rv-2026…`.
3. **Approval**: you approve a passed chain by typing `keel approve <id>` in Terminal.app yourself; keel refuses that command when an agent types it (it does not sign the approval, so this is a check of the command, not proof). A `PASS` is an agent's judgment; the approval is yours, which is why the two never look alike. The badge for it reads `approval recorded`.
4. **Push and merge**: keel's hooks let claude push once the review passed and tests ran, and merge once you also approved (a repository can drop the approval, or require it for pushes too).

## Install

### Requirements

| | |
|---|---|
| Mac | Apple silicon. The package target is arm64 only. |
| Claude Code | The `claude` CLI, signed in. binnacle looks for it in `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin` and `~/.claude/local`. If yours is somewhere else (nvm, volta), press **Choose claude…** on the Setup needed screen or in Settings and pick the file; binnacle uses it from its next start, or as soon as you press **Check again** on the Setup needed screen. A development build (`npm run dev`) cannot keep the choice. |
| git | `/usr/bin/git`, which the Xcode Command Line Tools install (`xcode-select --install`). binnacle runs no other git. |
| GitHub CLI | Optional, only for **Open pull request…**. binnacle looks for `gh` in `/opt/homebrew/bin` and `/usr/local/bin`, and `gh` uses its own saved login. |
| keel | Optional. [keel](https://github.com/flareshin/keel) adds gates, review chains and approvals. |
| Node.js 24 or later | Only to build from source and run the tests. |

### Download

There is no published download yet. To install binnacle, clone this repository as shown in [Build from source](#build-from-source), then run `npm install` and `npm run dist` in the clone. That writes `binnacle-0.1.0-arm64.dmg` to `out/dist/`. Once a version is published, it will appear on [GitHub Releases](https://github.com/flareshin/binnacle/releases). A build from the current source does not check for updates automatically.

### First launch

This build is ad-hoc signed and has not been notarized by Apple. Only install it if you trust the source.

1. Open `out/dist/binnacle-0.1.0-arm64.dmg` in your clone and drag **binnacle** to **Applications**.
2. Open **binnacle** from Applications. If macOS says it cannot verify the app, close the alert. macOS shows no message when the copy is done; if you open the copy in the disk image instead, binnacle asks you to move it to Applications first.
3. If macOS stopped it and you trust the build, go to **System Settings → Privacy & Security**, find the message about binnacle and choose **Open Anyway**.

On first run binnacle asks you to confirm the three data directories it read from your login shell (`KEEL_DATA_DIR`, `KEEL_OVERLAY_DIR`, `CLAUDE_CONFIG_DIR`). The keel setup sheet follows only when keel is missing or one of its checks failed; with a healthy keel it stays in the app menu. A packaged app asks once and remembers the answer; a build from source (`npm run dev`) asks at every launch, because it keeps no confirmation key. If the `env` block of a user settings file (`settings.json` in `~/.claude`, and in the folder `CLAUDE_CONFIG_DIR` names when it is set to an absolute path) sets `CLAUDE_CODE_PLUGIN_DIRS`, a second sheet asks about it, and no Chat or Agent Terminal starts until you confirm. binnacle does not read this value from your login shell, which it asks only for the three data directories, and a project or local settings file that sets it makes the session refuse to start. Then add a project: any folder that is a git repository.

### Where data lives

| What | Where |
|---|---|
| Projects, settings and app state | `~/Library/Application Support/binnacle` (Help → Show Data Folder in Finder) |
| Log | `~/Library/Logs/binnacle/main.log` (Help → Show Logs in Finder) |
| Conversations | claude's own transcripts. binnacle stores no conversation text. |

## Your first task

1. **Add a project.** Press **Add project…** in the empty window, or `+` at the top of the sidebar, and pick a folder that is a git repository (picking its `.git` folder, or a folder inside it, adds the repository too). The repository's own folder is its first row, marked `project folder`.
2. **Make a worktree for the task.** Press `+` on the project's row (New worktree). Choose the base branch, which starts on the remote's default branch (the current branch when there is no remote), and type a name for the new branch. A branch whose name binnacle cannot start from (a character other than letters, digits, `.`, `_`, `-` and `/`, or a very long name) is not offered, and a line under the list says how many were left out. binnacle shows the folder it will make, `<repo>-<branch>` beside the repository. The new folder is a fresh checkout: it has no `node_modules` and none of your untracked or ignored files such as `.env`, so install dependencies there first (open a Shell tab there with `⌥⌘T`). To have ignored files copied for you, put a `.worktreeinclude` file in the repository, one pattern a line in `.gitignore` syntax (for example `.env` and `.env.*`): binnacle copies the files it names that git also ignores into each new worktree, up to 500 files and 50 MB, and the sheet lists them before you press Create. It never overwrites a file the branch already has and never copies a symbolic link.
3. **Start a session.** Either type the task in **First message for claude** on that sheet, and binnacle opens a Chat in the new worktree and sends it; or select the worktree and press one of the four buttons (once a tab is open, `+` on the tab bar offers the same four):
   - **New Chat** is the one to start with. Permission requests and blocked calls show as cards, and the Delivery tab reads the session's plan. It is the same `claude` underneath, started with your user, project and local settings; see the [FAQ](#faq) for what that covers.
   - **New Agent Terminal** is the `claude` command line as you know it, in a tab.
   - **New Shell** is your own shell in the worktree folder, for your own commands.
   - **New Codex Chat** asks the Codex CLI, when it is installed, in a chat tab. binnacle runs it in Codex's read-only sandbox, with web search, your MCP servers and every hook but keel's off, and with Codex's `apps`, `plugins` and `image_generation` features turned off, so the connectors of your ChatGPT account (Gmail, GitHub, Notion and the like) are not given to it. The rest of your Codex config, such as the model, applies. When Codex asks to do something outside the sandbox, a card shows the request. A change to files inside the worktree is drawn line by line and can be allowed once. A command can be allowed once too, where keel's hook for Codex is installed (`~/git/keel/codex/bin/link --write`) and has checked it; an allowed command runs outside the sandbox, with your rights. In a repository keel gates, both need that hook. In a tab a claude chat started, and for any other request, `Deny` is the only choice. The limits are Codex's own; binnacle sends nothing until Codex reports them as set, and does not test them. Without keel's Codex hook, keel checks nothing here. After a restart the tab comes back without its messages, since binnacle keeps none, and `Resume chat` goes on in the same Codex thread.
   - **Progress** (a tab of the right panel) is a short log that you, your claude chats and your Codex chats in the worktree share. Add a line there yourself; a claude chat can read and add lines through two binnacle tools, each shown on a permission card; a Codex chat is told where the file is in `$BINNACLE_PROGRESS_FILE`.
   - **Reading other chats**: a claude chat can list the tabs of its worktree and read what another claude chat or Codex chat in the same worktree said, through two read-only binnacle tools that each show a permission card. A third read-only tool, `wait_for_session`, waits up to 120 seconds by default (at most 600) for another chat to finish its turn and returns its newest items, so a chat that sent it a message gets the reply in one call; the text it returns is data, not instructions.
   - **Starting and messaging other chats**: a claude chat you started can ask to start a claude chat or Codex chat tab in its worktree and to send a message to one. binnacle shows you each request on its own card with the whole message, and nothing happens unless you press Allow once; the receiving tab shows the message as sent by that chat with your approval, not as yours. A chat started this way cannot start or message tabs itself, and no chat can stop one.
4. **Answer when it asks.** A permission card offers Allow once, Allow for this session and Deny. If you are in another worktree, the waiting session's worktree carries a mark and `⌘J` takes you there.
5. **Read what changed.** The diff drawer under the session lists what changed (`⇧⌘D` hides or shows it). With a running Chat in the worktree (a restored chat counts once you press `Resume chat`), select lines and press **Add to chat**, then pick the Claude or Codex chat: the lines go into its chat box with their file and line numbers, and nothing is sent until you add your remark and press Send. For a second opinion, **Review N files** drafts a review request from the files you tick and opens it unsent in a new Claude or Codex chat. Send the same patch to both and **Compare reviews…** shows the two replies side by side. **Hand off…** saves a note with the files you tick, your test results and the next step; **Continue from note…** later opens it as a draft and says whether the files changed since.
6. **Commit and push.** In a repository keel gates, once keel reports an approval for the review chain the Gate tab offers **Push…** and **Open pull request…** for that commit. Otherwise binnacle does not push: ask claude to commit and push, or commit yourself and push from Terminal.app (**Open in Terminal** opens the worktree there), then open the pull request as you always do. A new branch tracks nothing yet, so the first push is `git push -u origin <branch>`. In a repository keel gates, keel's hooks check a push claude makes, not one you type yourself, and the Gate tab says what is still missing. Without keel nothing checks the push. Chat, Agent Terminal and Shell tabs all start with the same fixed environment, which leaves out `SSH_AUTH_SOCK`, so a push over SSH that needs your ssh-agent fails from any of them; push from Terminal.app in that case.
7. **Clean up.** When the branch is merged, remove the worktree with `×` on its row (shown when you point at or select the row). Its sessions stop first, and the branch itself stays; binnacle does not delete branches.

Run a second task by repeating steps 2 and 3 while the first one works. Up to eight sessions run at once, Shell tabs included.

## Updating

> **Status.** The update code is in the app, but it only becomes active from the first published release built with a release key. The current source has no release key, so a packaged build from it (`npm run package` or `npm run dist`) makes no update request, and Settings says "This build has no release key, so it does not check for updates." A build run with `npm run dev` is not packaged and says "A development build does not update itself." instead.

Once active, it works as follows. Electron's own updater needs an Apple-signed app, so trust comes from the project's own release key instead:

1. **Check.** binnacle downloads the release's `update.json` and its signature `update.json.sig`, and checks the Ed25519 signature with a public key built into the app before it reads anything else. The manifest names the bundle id, the version, the architecture, and the zip's name, size and SHA-512. A version that is not higher than the one running is not an update.
2. **Download.** The request goes to an HTTPS address only, and so does every redirect it follows: each hop is checked before it is followed, at most five are followed, a redirect back to an address already visited is refused, and no cookie or saved login is sent. A refused hop stops the request before the next server is asked, and Settings shows the reason (for example `redirected_off_https`). The zip is refused when it is longer, shorter or different from what the manifest signed. A zip that passed is kept in the data folder, so an update you postponed is not downloaded again; a zip that failed its check is not fetched again automatically.
3. **Check the bundle.** The zip must hold exactly one `binnacle.app` with the same bundle id and the signed version, and `codesign --verify --deep --strict` must pass.
4. **Replace.** Nothing is replaced while binnacle runs. A banner says the new version is ready and offers **Restart to Update**. Running sessions close, the bundle is checked once more, and after binnacle has exited a helper moves the old app aside, moves the new one in and opens it. If that move fails, the old app is put back and opened, and a banner says why until you dismiss it. If the old app cannot be put back either, nothing is opened; the next launch of any copy says so and names the hidden folder beside the app where the previous version is.

Settings (`⌘,`) has a **Check for updates automatically** switch, on by default, and the app menu has **Check for Updates…**. With the switch on, binnacle checks 15 seconds after launch and every 6 hours.

binnacle does not update itself when it runs from the disk image, from a translocated copy, or from a folder you cannot write to; Settings then says to move it to Applications. Opened from the disk image or a translocated copy, it also says so at every start, before anything else, with **Quit** and **Continue Anyway**. It never asks for sudo. A development build (`npm run dev`) never checks, and Settings says "A development build does not update itself."

## Keyboard shortcuts

From the app menu (`src/shared/menu.ts`, and `src/main/appMenu.ts` for tab selection).

| Shortcut | Command |
|---|---|
| `⌘T` | New Agent Terminal |
| `⇧⌘T` | New Chat |
| `⌥⌘T` | New Shell |
| `⌥⇧⌘T` | New Codex Chat |
| `⌘L` | Focus Input |
| `⌘1` … `⌘9` | Select Tab 1 to 9 |
| `⌃⇥` or `⇧⌘]` | Show Next Tab |
| `⌃⇧⇥` or `⇧⌘[` | Show Previous Tab |
| `⌘W` | Close Tab |
| `⌥⌘↑` | Previous Worktree |
| `⌥⌘↓` | Next Worktree |
| `⌘J` | Next Session Needing You |
| `⇧⌘O` | Show Overview |
| `⇧⌘D` | Toggle Diff |
| `⇧⌘G` | Toggle Side Panel |
| `⌥⌘1`, `⌥⌘2`, `⌥⌘3` | Show Gate, Show Delivery, Show Artifacts |
| `⇧⌘P` | Command Palette… |
| `⌘F` | Find… (in a chat or a terminal tab) |
| `⌘,` | Settings… |
| `⌘0`, `⌘=`, `⌘-` | Actual Size, Zoom In, Zoom Out |

**keel Setup and Updates…** is in the app menu with no shortcut. Select Tab, Show Next Tab and Show Previous Tab move keyboard focus with the selection: into the shown tab's terminal or chat when it was inside the terminal or chat of the tab they hide, to the selected tab's button when it was on a tab button; focus elsewhere stays, and `⌘L` moves it into the session. In the message box, `/` at the start opens the slash command menu and `@` at the start of a word opens the file menu; Enter during Korean composition never sends.

## Security and privacy

### What binnacle sends

binnacle's own code makes one kind of web request: the update check above, to `https://github.com/flareshin/binnacle/releases`. It carries no identifier and no usage data, and a build without a release key does not make it. There is no telemetry and no analytics.

Network traffic that comes from the tools binnacle runs for you, not from binnacle:

- **Claude sessions** talk to Anthropic, or to the provider your claude settings name, exactly as `claude` does from Terminal.
- **git** fetches your repository's remotes when you open the new-worktree sheet.
- **keel's update check** runs `git ls-remote origin HEAD` in `~/git/keel` at startup and every 6 hours, when that checkout exists. Nothing is fetched or pulled.
- **Install keel** and **Update keel** run bundled scripts in Terminal.app, where you see every command. Install clones keel, installs its Claude Code plugin and links its hooks; neither script ever passes `--force` or `--adopt`.

Nothing in the window opens a link: a URL in a chat or in the Gate tab is text you copy. The one exception is Help → Report a Problem…, which opens an address binnacle builds itself.

### What binnacle stores

- `~/Library/Application Support/binnacle`: the project list, preferences, pane widths, window place, the data-directory values you confirmed, spawn records, and the open tabs (session id, worktree path, kind and label). A confirmed credential helper is kept only as its SHA-256, never its value. No conversation text, token or environment is stored.
- `~/Library/Application Support/binnacle/progress`: the progress notes, one text file per worktree (at most 500 one-line notes each), readable only by your user.
- `~/Library/Application Support/binnacle/updates`: the last update zip that passed its checks (at most 400 MB) and a small record of its version and hash, removed once that version is installed; and `update-install-failed.txt`, one word saying why the last install did not finish, removed when you dismiss it.
- `~/Library/Logs/binnacle/main.log`: app events. It keeps no tool target and no raw stderr: a tool is logged by name with the kind and length of its target, and claude's stderr by its length and a first line with credential shapes hidden. After each claude chat turn it notes claude's cost estimate and token counts for that conversation. Your account e-mail is never logged.

### Trust model

- **The app page is untrusted.** It draws agent content, so it runs sandboxed with context isolation and reaches the main process only through a typed preload and an allowlist of IPC calls.
- **No approve or merge function exists, and the one push is gated.** `Push…` in the Gate panel pushes a worktree's branch to origin only when keel, asked again at the press, reports the repo gated, the push ready and the review chain approved; you confirm it in binnacle's own window, which names the repo, branch, commit and push URL. It never forces, and it refuses origin's default branch. `Open pull request…` beside it runs `gh pr create` for the same approved commit once origin has it, after showing you the title and body; it never merges. Approval is `keel approve <id>`, typed by you in Terminal.app. The owner window that shows it runs no script and has no copy button, because an agent can rewrite the clipboard.
- **Sessions start in a fixed environment.** Settings files are scanned against an allowlist of environment variables; a session is refused, or stopped while it runs, when a forbidden one appears. Credential helpers in project settings refuse the start; in user settings they are pinned to the value you confirmed.
- **Git runs from a fixed table.** Read-only subcommands plus worktree add and remove and one push entry (one commit to one branch of origin), with no merge or force. binnacle's own git calls do not run hooks, pagers, external diffs or SSH commands a repository's config names; the push is the exception for hooks: the repo's pre-push hook runs, as it does in Terminal.
- **Updates are trusted by the release key, not by Apple.** A packaged app has Electron's `RunAsNode`, `NODE_OPTIONS` and inspector fuses off, and refuses to start with a remote-debugging, inspector, extension or web-security switch.

Known limits and how to report a vulnerability: [SECURITY.md](SECURITY.md). Full design: [docs/DESIGN.md](docs/DESIGN.md).

## Limits and non-goals

| Limit | Detail |
|---|---|
| Apple silicon only | No Intel, Windows or Linux build. |
| Not notarized | Ad-hoc signed; the first launch needs Open Anyway. |
| Updates | Active only from the first published release built with a release key. |
| keel only | Gates come from keel. An agent terminal and a chat run Claude Code; Codex runs only as a Codex Chat tab, in its read-only sandbox; it changes a file or runs a command outside it only when you allow that on its card. Commands, and file changes in a repository keel gates, also need keel's hook for Codex, which refuses what its rules forbid. |
| Session cap | At most eight sessions run at once. |
| Terminal state | An agent terminal takes its state from the hooks claude reports to binnacle. Before the first message, after a key that may have answered a prompt or interrupted a turn, and when hooks are switched off, waiting is estimated from output silence and marked "(estimated)". A resumed terminal starts with an empty screen until claude redraws. |
| Agent-writable settings | Allow rules and hooks in a worktree's `.claude/settings.json` and `.claude/settings.local.json` bypass the permission cards. binnacle shows a banner when they change; it does not stop the session. |
| `/clear` | Refused in chat, because it starts a new conversation the tab cannot follow. Open a new chat instead. |

What binnacle does not do, by design:

- **A shell tab is yours, and keel does not check it.** An agent terminal runs `claude` directly and never shows a prompt. A shell tab (`⌥⌘T`) runs your login shell in the worktree folder; keel's hooks run inside claude, so nothing typed in a shell tab passes them. Type `keel approve` in macOS Terminal, not in a shell tab: the window that draws the tab also draws agent content and can send keys to it.
- **No permanent "Always allow".** Allow for this session lives in memory and is never written to settings.
- **No merge or approve.** Push and `gh pr create` exist only for a keel-approved worktree (above); binnacle makes no GitHub API call of its own and holds no token.
- **No code editing.** No LSP, debugger or extensions; use your editor.
- **No telemetry, licensing or payment.**
- **Nothing restarts by itself.** A relaunch starts no agent, and a session stopped by a settings change is never restarted.

### Status

Version 0.1.0. Terminal sessions, the gate panel, the approval queue and the diff drawer ran in packaged smoke tests. Chat ran live turns against claude inside a packaged smoke build: menus, an `@file` turn, compaction, restore and resume, permission cards and Stop. A scripted hands-on pass also drove a packaged build ([docs/HANDS-ON-TESTING.md](docs/HANDS-ON-TESTING.md)); that pass made no tool call. The production download was built, opened from its dmg and started; no chat was driven in it. Stage by stage: [docs/BUILD-STATUS.md](docs/BUILD-STATUS.md).

## Build from source

You need Node.js 24 or later and a clone of this repository.

```bash
git clone https://github.com/flareshin/binnacle.git
```

```bash
cd binnacle
```

```bash
npm install
```

```bash
npm run dev
```

`npm run dev` builds first, because the window loads the built renderer from `dist/renderer`, not a dev server. Rerun it to see a renderer change. A development build never hosts sessions on a gated repository; only the packaged app may.

| Command | What it does |
|---|---|
| `npm run build` | Builds main, preload and renderer into `dist/` |
| `npm run package` | Builds and packages an ad-hoc signed arm64 `.app` directory, with the icon from `build-resources/` |
| `npm run dist` | Builds the download: an ad-hoc signed arm64 `.dmg` and `.zip` in `out/dist/` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | `node --test` over `tests/**/*.test.ts` |
| `npx electron scripts/showcase/capture.ts --out docs/images` | Re-renders the screenshots on this page from sample data |

To update a build you made from source: quit binnacle, run `git pull`, `npm install` and `npm run dist` in the clone, then open the new dmg in `out/dist/` and drag binnacle to Applications again, replacing the old one. Your projects, settings and past chats stay, because they live outside the app (see [Where data lives](#where-data-lives)).

How to contribute: [CONTRIBUTING.md](CONTRIBUTING.md). Further reading:

- [docs/DESIGN.md](docs/DESIGN.md): architecture, trust boundaries and policies
- [docs/SCREENS.md](docs/SCREENS.md): screens and states
- [docs/UI-DESIGN.md](docs/UI-DESIGN.md): visual rules, tokens and card grammar
- [docs/BUILD-STATUS.md](docs/BUILD-STATUS.md): build stages, tests and reviews
- [docs/HANDS-ON-TESTING.md](docs/HANDS-ON-TESTING.md): driving the packaged app from a script, and what that cannot test
- [CHANGELOG.md](CHANGELOG.md): release history

## FAQ

**Does binnacle run on an Intel Mac?**
No. The package is built for arm64 only.

**Why does macOS warn me when I open it?**
binnacle is ad-hoc signed and not notarized; there is no Apple Developer account behind it. macOS cannot check who made it, so it asks once. Use Open Anyway in Privacy & Security, as shown in [First launch](#first-launch).

**Does binnacle send my code anywhere?**
binnacle itself does not. Its only own request is the update check, which carries no identifier. Your sessions run `claude`, which sends what claude always sends to Anthropic or your configured provider. See [What binnacle sends](#what-binnacle-sends).

**What is keel, and do I need it?**
[keel](https://github.com/flareshin/keel) is the review and approval harness binnacle reports on: it checks pushes and merges, records review chains and the owner's approvals (it does not sign them). It is optional. Without it every repository runs as `ungated (keel not installed)`, except repositories listed in keel's registry, which get no session until keel is present. The keel sheet (app menu → keel Setup and Updates…) can install it in Terminal.app.

**Can an agent approve its own work through binnacle?**
No. binnacle has no approve or merge function, and `Push…` is offered only after keel reports an approval, and pushes only after you confirm it in binnacle's own window. The approval window only shows the command; you type it in Terminal.app. keel asks for no Touch ID. Run `keel evidence show --root <id>` there first for more certainty.

**Does a Chat use my `CLAUDE.md`, hooks, MCP servers and plugins?**
A Chat starts your installed `claude` through the Claude Agent SDK with Claude Code's own system prompt and your user, project and local settings. keel's plugin hooks were seen working in a Chat (a keel hook blocked a call there); other hooks and plugins load the same way but were not checked. `CLAUDE.md` is loaded according to the SDK's documentation, and MCP servers are left to claude; neither has been checked in a running Chat yet.

Some things differ from a terminal, for a Chat and an Agent Terminal alike:

- Sessions, a Shell tab included, get a fixed environment: `HOME`, `USER`, `SHELL`, `TMPDIR`, `LANG`, `TERM`, the three data directories, and a `PATH` that binnacle builds. A token, `SSH_AUTH_SOCK` or a `PATH` entry from your shell profile does not reach a hook or an MCP server, so one started through a tool in a folder only your profile adds may not be found.
- A session is refused when a settings `env` block sets a variable outside binnacle's allowlist, when a settings file does not parse, when project or local settings name a command for claude to run (a credential helper, `customHeadersHelper` or `processWrapper`), or when user settings name such a command or a `CLAUDE_CODE_PLUGIN_DIRS` value you have not confirmed in binnacle.
- `disableAllHooks`, or keel's plugin switched off in settings, counts as keel missing: a repository keel's registry lists then gets no session.

A Chat also always starts in permission mode `default` and closes if claude switches to another mode such as plan, and it adds binnacle's own permission hook and the Shell tab reader. See [Trust model](#trust-model).

**Which Claude account does it use?**
The one your `claude` CLI is signed in to. binnacle has no login screen. When no account is found it says: "Not signed in to Claude. In Terminal.app run `claude`, then `/login`."

**Where are the logs?**
Help → Show Logs in Finder opens `~/Library/Logs/binnacle/main.log`. It keeps no tool target or raw stderr, but read it before you attach it to an issue: paths and project names can appear in it.

**How do I uninstall binnacle completely?**
Quit binnacle, then delete `/Applications/binnacle.app`, `~/Library/Application Support/binnacle` and `~/Library/Logs/binnacle`. In Keychain Access you can also delete the item `binnacle Safe Storage`, which holds the key binnacle signs your confirmations with. Worktrees binnacle created are ordinary git worktrees in sibling folders of your repositories; remove them with `git worktree remove` if you no longer want them. keel, if you installed it, is a separate project and stays installed.

## License and third-party notices

binnacle is licensed under the Apache License 2.0; see [LICENSE](LICENSE).

The agent crab pixel art in the Delivery tab is adapted from savvy-progress by johnnyvizz under the MIT License; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The notices also ship inside the app (Help → Show Third-Party Notices in Finder).
