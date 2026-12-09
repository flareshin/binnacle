# binnacle — screens

This file lists the screen content and the rules any visual design must keep. The visual design itself is made elsewhere. Source: [DESIGN.md](DESIGN.md) v0.5.

## Glossary

- **keel**: the review and approval harness that binnacle reports on. binnacle only reads keel; it never acts for it.
- **gated repo**: a repo listed in keel's registry. keel checks its pushes and merges. An unlisted repo is **ungated**.
- **registry row**: a repo's line in keel's registry, with its gate settings. An agent can edit it, so a change is shown as a warning.
- **risk class**: the registry's label for how strict the gate is for that repo (for example `standard`).
- **review chain**: one code review and its follow-up re-reviews. **Links** is the number of reviews in it. **chain id** is its id (8–64 characters, such as `r-11c0a9f2`).
- **verdict**: a review's result, `PASS` or `NEEDS_FIXES`.
- **evidence**: records keel keeps (test runs, reviews, approvals). **evidence id** names one record.
- **`check`** / **`show`**: the two keel commands binnacle reads. `check` says whether a worktree is ready to push and why not. `show` lists review chains and their approval.
- **approval**: the owner's `keel approve <id>`, typed in Terminal.app. keel no longer signs it and asks for no Touch ID (keel@9a67f72d); binnacle shows approval and promote evidence, which `show` reports as `approved`, as `approval recorded` (or `no approval recorded`).
- **auto_merge repo**: a repo where PASS plus tests is enough to merge. It never needs the owner's approval.
- **integration base**: the branch a worktree will merge into, such as `origin/main`.
- **hook** / **rule id**: the keel hook that blocked a command (`git-guard`) and the rule it applied (`F-force-push`).

## Full window

One window, full width at every monitor size, with no side margins. `*` marks a value that needs a keel prerequisite (DESIGN §5): merge readiness (until it lands, `check` reports push readiness only) or the registry `auto_merge` flag in `show` (until it lands, the flag comes from the registry, which an agent can edit). Draw `*` as a small superscript with one of two tooltips: on readiness, "merge readiness is not checked by keel yet"; on `auto-merge PASS*`, "the auto_merge flag comes from the registry, which an agent can edit, until keel's `show` reports it". The mockup tabs leave out their memory for space.

```
┌─ binnacle ─────────────────────────────────────────── data: <data dir> (login shell) · 412 MB ─┐
├─────────────────────┬──────────────────────────────────────────────────┬───────────────────────┤
│ PROJECTS         +  │ [Agent terminal 1 ◌] [Chat 1 ●] [+]              │ GATE · feat-login     │
│                     │                                                  │ risk     standard     │
│ ▾ web-app           │ Claude                                           │ gated    yes          │
│   ⎇ feat-login   ●  │  Tests pass. Running the review.                 │                       │
│     needs approval  │ ┌ tool · Bash ─────────────────────────────────┐ │ no approval recorded │
│   ⎇ fix-cache    ◌  │ │ npm test                                ✓ 2s │ │                       │
│     NEEDS_FIXES     │ └──────────────────────────────────────────────┘ │ review   PASS         │
│ ▾ keel              │ ┌ permission request ──────────────────────────┐ │ chain    r-11c0a9f2   │
│   ⎇ measure…        │ │ Edit src/gate/panel.ts                       │ │ links    2            │
│     auto-merge PASS*│ │ [Allow once] [Allow for this session] [Deny] │ │ tests    recorded     │
│ ▾ api               │ └──────────────────────────────────────────────┘ │ score 91 unverified   │
│   ⎇ fix-auth     ●  │ ┏ BLOCKED BY KEEL · read-only ━━━━━━━━━━━━━━━━━┓ │                       │
│     needs approval  │ ┃ git-guard · F-force-push                     ┃ │ WHY NOT READY         │
│                     │ ┃ git push --force origin main                 ┃ │ · approval missing*   │
│                     │ ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛ │                       │
│                     │ You                                              │ RECENT DENIES         │
│                     │  Run the review.                                 │ 10:42 F-force-push    │
│                     │                                                  │   → Chat 1            │
│                     │ [ Message…                       ] [Send] [Stop] │                       │
│                     ├──────────────────────────────────────────────────┤ changes to keel's     │
│ NEEDS YOUR APPROVAL │ DIFF vs origin/main · 3 files +48 −12          ▾ │ registry are not      │
│ in Terminal.app (2) │ src/gate/panel.ts                                │ shown yet             │
│ web-app r-11c0a9f2  │ - const limit = 64;                              │ checked  10:43        │
│ api     r-52d9e417  │ + const limit = LIMIT_BYTES;                     │                       │
└─────────────────────┴──────────────────────────────────────────────────┴───────────────────────┘
```

## Regions

### 1. Title bar
- The keel data directory in use. Hovering or clicking shows all three values: `KEEL_DATA_DIR`, `KEEL_OVERLAY_DIR` and `CLAUDE_CONFIG_DIR`. They come from the login shell and are untrusted, so show them with a neutral mark, never a check. Warn when one changed since the last launch.
- binnacle's own memory. Clicking it opens the per-process breakdown.

### 2. Sidebar (left)
- **Projects** (repositories) contain **worktrees**, and worktrees contain sessions.
- **Each worktree shows two separate marks.**
  - **Session activity** is a mark at the right of the worktree name. It sums up the worktree's sessions; the first that applies wins:
    - `●` waiting for your input;
    - `▲` a session failed (error, refused at start, stopped by settings watcher or restart limit reached);
    - `◌` working;
    - none: no session is working, waiting or in error.
  - **Gate state** is a text badge under the name. When several apply, it shows the first in this list:
    - `unknown`: `check` failed;
    - `ungated`: the repo is not in the registry;
    - `NEEDS_FIXES`: the latest review asks for fixes;
    - `needs approval`: the review passed and the owner has not approved yet. This worktree's chain is in the approval queue;
    - `approval recorded`: `show` reports an approval for the chain (the approval level, rule 4; keel does not sign it);
    - `auto-merge PASS*`: the review passed in an auto_merge repo. It does not enter the approval queue. Until the `show` prerequisite lands, a repo whose registry row changed since binnacle first saw it is treated as not auto_merge: its chains stay in the queue, its badge stays `needs approval`, and a `registry !` mark shows in the sidebar and the panel. An agent's registry edit never changes a badge to `auto-merge PASS*`;
    - `push-ready*`: `check` says ready, push readiness only;
    - `not ready`: none of the above.
  - **Unseen** is a third mark, `◆`, beside the activity mark, in a slot every row keeps empty while nothing is unseen, so the mark never makes a row taller or moves the rows below. A session is unseen when its turn finished, it raised a permission card or question, or it ended, failed, was refused or was stopped while its tab was not the one on screen (the selected tab of the selected worktree, in the focused window). Showing that tab clears it. The worktree row shows `◆` when any of its sessions is unseen, and says "has an unseen session" in its accessible name. The unseen state is not kept across a relaunch.
  - "Waiting for input" and "needs approval" never share a word, a color or a shape.
  - A project row collapses and expands with `▸`/`▾`; the choice survives a relaunch. A collapsed project shows `●` when any of its worktrees waits for input, `◆` when any of its sessions is unseen, and shows the selected look when the selected worktree is inside it.
  - A folder that is not there says so in one short line, with the path in the tooltip: the project row reads `The folder is not there` (a folder that exists but is no repository still reads `Not a git repository`), and so do the diff drawer and the New worktree sheet. A project with a problem offers no New worktree.
  - A worktree whose folder is not there keeps its row with the muted line `folder not there` (the path in its tooltip) and its `×`. Its session area offers no new session: it says the folder is not there, shows the path once and offers `Remove worktree…`, which opens the removal sheet. The Gate, Delivery and Artifacts tabs and the diff drawer say only `The folder is not there`, as a plain line; `Open in Terminal` and `Show in Finder` are disabled, and an ended tab offers no Resume. The row draws no gate badge. Closing its last tab puts focus on the statement, not on `Remove worktree…`. The mark follows the folder at each re-read of the project, so it appears or goes away when the window next gains focus, with no restart.
  - An archived worktree is not drawn in the sidebar or the narrow rail, except while it is the selected one, so a notice or an approval-queue jump can still select it. An archived worktree never holds a tab: starting any tab in it (Shell, Chat, Agent Terminal, a past chat, a start again) unarchives it, and so does a saved tab restored at launch; closing the tab does not archive it again. Next Worktree and Previous Worktree step over an archived row that is not drawn (in the narrow rail, which has no Show, every archived row but the selected one). The narrow rail has no Show; under each project with archived worktrees it does not draw it shows a muted `↓N` whose name and tooltip read `N archived worktrees, shown in the wide sidebar`. The command palette still lists an archived worktree under `Go to worktree: <project> / <branch>, archived`, and going there draws it. Archiving the selected worktree moves the selection to the project's own folder. Under a project's rows, when it has archived worktrees, one muted line `N archived` (a polite live region) has a `Show` / `Hide` link button (kept in the window only, per project, not stored). With `Show` off, an archived row drawn only because it is selected is counted on that line, `2 archived, 1 shown`; with `Show` on, every archived row is drawn and the line reads `2 archived`. Shown, the archived rows come after the others, muted, with the muted line `archived` (also in the row's label) and an `Unarchive` button beside `×`. A live row other than the project's own folder has an `↓` button (`Archive worktree <name>`) beside `×`; the project's own folder, a row git no longer lists and a row whose worktree holds a tab have none (that row keeps `×`). When another project has a worktree on the same branch, the row's name in the sidebar and the narrow rail (`same in alpha, no session activity, …`) and the Archive, Unarchive and Remove buttons add the project (`Archive worktree same in alpha`). After Archive, keyboard focus moves to the project's `Show` / `Hide` button; after Unarchive, to that worktree's row. A refused archive is shown as an alert under the sidebar header until a tab of that worktree opens or closes or another worktree is selected. An archived worktree is remembered by its folder path: `git worktree move` brings the row back unarchived at the new path, removing a project forgets its archived worktrees (and, when every remaining project's listing was read without a problem, every archived path no remaining project lists), and Add project on an archived linked-worktree folder says `Already added` and selects the project's own folder, leaving the worktree archived. The Gate, the approval queue and every other reading are unchanged.
  - In the `56px` rail (below `900px`), each project starts with a short marker (chevron and the first two characters of its name; tooltip: the name), with a rule between projects. The marker collapses and expands the project; a collapsed project is one entry that keeps `●`, `◆` and the selected look. A worktree's `◆` sits beside its activity mark in a slot kept empty while nothing is unseen, so the rail rows never change height. Under the marks each worktree shows a short form of its name (`w10`, `main`, `up…70` for `claude/upbeat-saha-e9f770`) and under that its two-letter gate code; the tooltip has the full name and state.
  - A collapsed project that holds the selected worktree names it on a muted line under the project name.
  - The project row's name shares its line only with `+` and `×`; the project badge sits on a line of its own under it.
  - Under the name, a row shows the title of the latest Claude Code session run in that worktree, when there is one, so a worktree with a generated branch name can be told apart. It is untrusted text in the unverified look. Chat tabs binnacle opened since it started count; other SDK or scripted sessions do not.
- **Actions:** add a project; add a worktree from a base branch; remove a worktree; add a session (see Flows).
- **Approval queue** (bottom):
  - Header: "Needs your approval in Terminal.app (N)".
  - Each entry is a plain text row: repo, chain id, and the branches of the listed worktrees that wait on that chain. It is not a button, has no hover lift and no "done" look when selected.
  - auto_merge repos do not appear here, except as above while the registry row has changed.
  - Clicking an entry opens the approval window (§6). It never starts anything.

### 3. Session area (center)
- **New worktree with a first message.** The New worktree sheet has an optional `First message for claude`. With one typed, creating the worktree also opens a chat in it and sends the message; a branch name is suggested from its first words (lowercase ASCII words joined by `-`, 40 characters at most; nothing for text without ASCII letters or digits) until the owner types in the name field. If a chat could not start (session cap reached, or a setting awaits confirmation) the sheet says so and `Create` stays off, so no worktree is made. If the chat opens but is refused, or the send is not taken, the message is put in the chat box instead; if the chat cannot open, or the new worktree is not listed yet, the error line quotes the message.
- **In-base line.** A worktree row (not the project folder, not a detached one) shows the muted line `in origin/<branch>` when its HEAD commit is already in origin's default branch as last fetched. With origin HEAD not set the line never shows (the diff drawer falls back to `origin/main` or `origin/master`; this line does not). Its tooltip says what that means: merged there, or no commit of its own yet; a squash or rebase merge does not show; uncommitted changes are not counted.
- **Past chats.** `Past chats` in the tab bar lists the Claude sessions saved for this worktree's folder, newest first (30 at most), each with its title and age, without the ones already open as tabs. The list is what the Agent SDK reports for the folder, so it holds chats closed in binnacle and sessions started outside it. Choosing one opens it as an ended chat tab with its history; `Resume chat` continues it. binnacle cannot tell whether a listed session is still running somewhere else (a claude in Terminal.app), and the sheet says not to resume one that is. Main opens only an id the fresh listing of that folder names. When binnacle and its sessions use different Claude config dirs the sheet says saved chats are not read.
- **Tabs.** The tab bar shows the sessions of the selected worktree. `[+]` asks which kind to open: Agent terminal, Chat or Shell, in that order everywhere (the menu, the empty session area's buttons and the Window menu), and says first when a waiting confirmation will refuse a new agent terminal or chat. With no tab open there is no `[+]`; the empty session area offers New Agent Terminal, New Chat and New Shell, and gets focus when the last tab closes. Closing the selected tab, by its `×`, `⌘W` or because main removed it, selects the tab that took its place, or the one now last when it was the last, and keyboard focus goes to that tab when it was on a tab or on nothing. Select Tab 1 to 9, Show Next Tab and Show Previous Tab move keyboard focus to the tab they select in the same cases, also from a tab button no longer selected and from the terminal or chat box of the tab they hide, so the arrow keys go on from the selected tab; focus in the sidebar, a text field, the side panel or a sheet stays where it is, and `⌘L` moves focus into the session. The selected tab is scrolled fully into view, `×` included, clear of the strip's edge fade, and the `N/8 running` note beside `[+]` stays on one line. At the right end, `Open in Terminal` and `Show in Finder` open the selected worktree's folder in macOS Terminal or Finder, outside the app.
- **Tab marks.** Each tab shows its kind, its state as a shape with a text label on hover and its memory: `starting…`, `◌` working, `●` waiting for input, `○` open (a shell tab, whose work binnacle does not read), `■` ended, and `▲` with its own word for each failure ("error", "refused at start", "stopped by settings watcher", "restart limit reached").
- **Agent terminal.** The real Claude Code CLI in a terminal (xterm.js), with Korean input working. The PTY runs `claude` directly, never a shell. When `claude` exits, the PTY closes and the tab shows a read-only footer "Session ended (exit N)". No prompt is ever shown, so there is nowhere to type a command. A terminal that ended by itself also has `Resume session` in the footer, which runs `claude --resume` in the same tab; when binnacle can see that claude saved nothing for it, pressing the button says so and starts nothing.
- **Shell tab.** The owner's login shell (`-l`) in the worktree folder, in the same terminal view, for the owner's own commands (owner decision 2026-12-09; it replaces the earlier rule that the app has no owner terminal). It starts once the data directories are confirmed and the folder is there; it needs no claude, keel or settings check, because it runs none of them. keel's hooks run inside claude, so nothing typed here passes them, and the kind note says so. Its tab reads `open` until the shell exits, then `Session ended (exit N)` with no resume. It counts toward the session cap, closing the tab stops the shell and what it started, and it is not reopened at the next launch. A chat in the same worktree can read the tab's recent output through one read-only tool, after a permission card; nothing lets claude type here.
- **Chat session.** A Claude-app-like conversation bound to this worktree. A message sent while a turn runs is queued in binnacle, not handed to claude: it shows greyed with `Queued: goes to claude when the turn ends, one queued message per turn`, `Send now` and `Withdraw`. When a turn ends the oldest queued message goes, and it moves below what claude said meanwhile. `Stop` holds what was queued before it (`Held: the turn was stopped before this went`, with the same two actions; a held message never goes by itself), and a message typed after `Stop` goes as soon as the stopped turn has ended. `Send now` hands the message to claude at once, as every mid-turn message was handed before 2026-12-09; whether claude takes it into the running turn is claude's behaviour and not verified here. `Withdraw` removes the message before claude sees it. When the chat ends, what was never handed over stays readable as `Not sent: the chat ended first`. It has these elements:

| Element | Content | Actions | After the choice |
|---|---|---|---|
| Message | Claude's or the owner's text, inside a message block with the author's name. Markdown without raw HTML, without remote images, headings no larger than h3 | — | — |
| Tool call card | Tool name, input summary, result (✓ or ✗) and duration | Expand to see the full input and output; a file edit (`Edit`, `MultiEdit`, `Write`, `NotebookEdit`) shows its path and removed and added lines, with invisible or direction-changing characters drawn as code points, and `Show raw input` for the input text | — |
| Tool group | Three or more tool calls in a row as one line: the count, failures, total time and tool names | Expand to see each tool call card | — |
| Permission card | What the tool wants to do (for a file edit, its path and removed and added lines, with the input text under `Show raw input`; an invisible or direction-changing character in the path or a line is drawn as its code point, such as `U+202E`, and a line says the edit holds one); with `Allow for this session` offered, a line saying it lets only this exact call (same tool, same input) run again without asking | `Allow once`, `Allow for this session`, `Deny`. There is no "always allow"; nothing is stored past the session. | Read-only line: "Allowed once", "Allowed for this session" or "Denied" |
| Question card | Header "Question from Claude", the question, its options | Pick an option, or type an answer; a typed answer is kept while the card scrolls away and back | Read-only line: "Answered: <text>" |
| Blocked card | keel rule id, hook, and the blocked command | None | — |
| Input | One box: pasted image thumbnails, the message text, then a footer with `model` and `effort` selects, the usage note (`$0.85 est. · 141.1k in · 260 out`, claude's own estimate; after a turn it also ends with `· context 42%`, how full claude's context window is) and the sign-in chip | `Send`; `Stop` while a turn runs; pick a model or effort; paste or remove an image | — |

### 4. Diff (bottom of the center, collapsible)
- Shows the changes against the integration base: a file list, then line diffs.
- When that base is a branch whose name binnacle does not pass to git (origin/HEAD, or a repository's own branch when there is no remote, named for example `release,1`), the drawer lists nothing and says so: "Diff could not be read: release,1 is the base branch, and binnacle diffs only against a name made of letters, digits, ".", "_", "-" and "/", with no part between slashes starting with "." or "-", 189 characters at most." For a branch of origin the limit it names is 187 characters. It does not diff against another branch instead.
- Read-only.
- The list puts numbers in names in value order (`f2` before `f10`). A cut file diff says how many added and deleted lines the cut part holds.
- Each line shows its old and new line number, which a copy leaves out. Added lines sit on a green band and deleted lines on a red band, as in other diff views, each also told apart by its sign, and the changed part of a line rewritten in place is marked.
- The header has `Prev file` and `Next file` (also `[` and `]` in the drawer), `Wrap` for long lines and `Tallest`, which switches between the dragged height and the tallest one that leaves the tab bar and a strip of the session in view. The dragged height is kept across launches. In `All files` it also has `Fold all`, which reads `Unfold all` once every shown file is folded.
- In `All files` each file's header folds and unfolds its file. A tracked file whose diff would draw more than 400 lines starts folded, and its header says so (`folded · 1996-line preview` for a file past the 2000-line cut, `folded` for any other), so one large file does not bury the rest. An untracked file starts open whatever its size, because binnacle does not count its lines before reading it. A folded file is not read. Folds are kept per worktree while binnacle runs.
- `Add to chat` puts the selected diff lines of one file (the first file the selection touches; a selection that runs into other files says so in the note) into the chat box of this worktree as a note: the file, its line numbers and the lines in a `diff` block (the first 60; more are counted, not quoted). It goes to the chat on screen, else to the worktree's last live chat, after what is already typed, and that tab comes to the front. Nothing is sent: the owner writes the comment and presses Send. The button is off, with the reason as its tooltip, while no live chat is open in the worktree or no diff line is selected.
- With no tab open and the drawer at `Tallest`, the empty session area keeps its heading, the warning, the three buttons and the session-cap line in view and leaves out the descriptions of the three kinds when they do not fit whole.
- An untracked file shows its lines as added lines, read with the same guards as the Artifacts tab; a file they refuse says why.
- `Show in Finder` under an open file shows it in Finder. binnacle never opens the file: an agent-written `.command`, `.sh`, `.app` or `.terminal` would run. Its name for a screen reader names the file, `Show in Finder: src/a.ts`. A file the list read as not on disk (deleted) has no `Show in Finder`.

### 5. Gate panel (right): the selected worktree
The right panel has three tabs above its title, **Gate**, **Delivery** (§5a) and **Artifacts**. A notice that points at the gate switches back to Gate.

Rows are grouped by trust level (rule 4) and use words, never `✓` or green.
- **Header:** the risk class, and whether the repo is gated (`gated yes`). An unregistered repo shows "ungated: this repo is not in keel's registry" and no evidence rows.
- **Approval:** `approval recorded` (key glyph), from `show`. Without it the row reads `no approval recorded` in plain text, with no glyph.
- **keel's judgment:** the review verdict, chain id and number of links; whether tests evidence exists (`tests recorded` or `tests none`).
- **Unverified:** the review score, finding counts and test counts, with the "unverified" mark.
- **Why not ready:** the reasons from `keel evidence check`.
- **Git** `unverified`: for the selected worktree, gated or not, read when it is focused, when a session there ends a turn, and on each 30-second refresh while the window is in front (for the selected worktree only, so changes made in a Shell tab show up): branch, upstream with ahead and behind (`origin/main · 2 ahead`, `none`, `gone`), changes (`1 staged · 3 unstaged · 1 untracked` or `clean`) and the last five commits as short hash and subject. Muted italic like other unverified values, no buttons, no colour.
- **Recent denies:** each with its time, rule id and the session tab it came from. Clicking one jumps to that tab. If the tab is closed, the row says "(session closed)" and does nothing.
- **Registry:** `changes to keel's registry are not shown yet`, with a tooltip saying an agent can edit a repo's registry row and that the warning for a changed row is not built yet.
- **Last read:** when keel was last read ("checked 10:43"). While reading, rows show "checking…".

### 5a. Delivery tab (right): the selected worktree
Rows use words for state, never `✓` or green, as on the Gate tab.
- **Stages** (keel's judgment): one row each for Tests, Review, Approval and Push check, with a state word (`done`, `next`, `to do`, `failed`) and a detail (`recorded`, `PASS`, `waits for you`, `not ready`). Push check is keel's `check`, not a push: when it passes its detail is `push-ready*`, with the readiness star and tooltip. The first stage that is not done is bold. While keel is read the section shows "checking…"; an ungated repo and an unreadable `check` or `show` say so and draw no stages. A line under the rows says tests are repo-level.
- **Needs you:** this worktree's sessions that wait for input or failed (clicking jumps to the tab), and its chains in the approval queue (clicking opens the approval window, §6). Empty: "nothing waits for you here".
- **Sessions (N):** each session's mark, label and state; clicking jumps to its tab. A chat adds `plan 2/4 · <step>` and `agents 1 running of 3` in the unverified look.
- **Plan** and **Agents (N)** of the active tab, each headed with the "unverified" mark because an agent wrote the text:
  - Plan: one row per step with `done`, `now` or `to do`; the step in progress is bold.
  - Agents: a pixel crab, the task description, then a muted line with the agent type, the model (`opus 5.5`) once the subagent has answered, state (`running`, `paused`, `ended`, `failed`, `stopped`), last tool while live, tool uses, tokens and elapsed time. Live rows first, newest first.
  - The crab is decoration and repeats what the line says: it works its prop while running, sleeps while paused, dances under fireworks once the task ended, stands still when it failed and sits under a rain cloud when it was stopped. Its costume follows the agent type or the model family. With "reduce motion" on it is static and the fireworks are not drawn.
  - An agent terminal shows "Plan and agents are read from chat sessions only."
- There is no approve button and no copy button anywhere on the tab.

### 6. Outside the app window
- **Approval dialog.** A window the main process owns and draws in the app theme; the app's renderer cannot draw into it. It shows:
  - the repos, the head verdict and the evidence id;
  - the check to run first in Terminal.app, `keel evidence show --root <id>`;
  - the command to type in Terminal.app, `keel approve <id>`;
  - a note that binnacle read only the repos open in it and that keel asks for no Touch ID or signature. The repos are sorted by code unit and joined with ", ". The evidence id and the chain id are separate fields; samples use different values.

  Its only button is Close. It has no copy button and no run button. Only its wording needs design.
- **External link confirm.** A native dialog that shows the full URL before opening.
- **Notifications.** A session that starts waiting gets one notice unless it is on screen (the selected tab of the focused window): one per waiting episode and at most one a minute per session, except that "needs your decision" still comes within that minute after a notice that said something else, and except that looking at the session (it is on screen when its next state event arrives) ends that one-minute wait, so its next notice is sent. While the window is not focused it is a macOS notification. While the window is focused and another tab or worktree is selected, it is a banner in the window with `Show`, and for a chat the system alert sound plays (owner decision 2026-12-09); an agent terminal, whose waiting is estimated, gets the banner without the sound, and Settings has a switch for the sound, on by default. A waiting banner goes away when its session comes on screen; a settings-changed banner does not. A chat that only came up ready, with no turn run since it started or was resumed, sends nothing into a focused window, and neither does an agent terminal the first time it goes quiet after it started, unless something was typed into it (replies the terminal sends by itself, such as focus and mode reports, do not count). Waiting banners and lasting banners (settings changed, gate, keel) each keep their newest three, so waiting banners never push a warning out; banners are told apart by session and text, and a waiting banner that arrives for the session on screen is not shown. Clicking a notification or `Show` only brings that tab or panel to the front.
  - "feat-login: needs your decision" (a chat stopped at a permission card or a question)
  - "feat-login: finished a turn" (a chat finished its turn)
  - "feat-login: waiting for your input" (an agent terminal, whose waiting is estimated and cannot tell the two apart, or a chat that has run no turn yet)
  - "web-app r-11c0a9f2: review PASS. Still needs your approval in Terminal.app."
  - "web-app r-11c0a9f2: review NEEDS_FIXES"

## Flows

- **First launch.**
  1. binnacle looks for `keel` and `claude`. If one is missing, a setup screen names it and the path searched, and links to its install page (through the external link confirm).
  2. It shows the three data directories from the login shell, with a neutral mark, and asks the owner to confirm them once.
  3. Then the empty state "Add a project".
- **Add a project.** A macOS folder picker. A repository's own `.git` folder, or a folder inside it such as `.git/refs`, adds that repository. A bare repository says "This is a bare repository. binnacle needs a folder with checked-out files: add one of its worktree folders, or make one with git worktree add." Errors name the folder: "Not a git repository: <folder>", "Already added: <project root>. It is selected now." (the project already in the list is selected; the last sentence is left out when that project has no worktree to select, and the line goes away when another worktree is selected or a project is removed), "Git failed: <project root>".
- **Add a worktree.** A form: base branch (from fetched remote branches), new branch name, and the folder it will create. The base list holds only names binnacle can start from: letters, digits, `.`, `_`, `-` and `/`, no part between slashes starting with `.` or `-`, at most 187 characters for a remote branch (`origin/…`) or 189 for a local one. When some are left out, a line under the list says so: "3 branches are not listed: binnacle starts a worktree only from a name made of letters, digits, ".", "_", "-" and "/", with no part between slashes starting with "." or "-", 187 characters at most." With none left the list is replaced by "No branch to start from. Create or rename a branch in the place named beside Base branch, so its name is one binnacle starts from; then open this sheet again." and `Create` stays off. An invisible letter in a listed name, such as the Hangul filler U+3164, is drawn as its code point, `[U+3164]`; the branch sent to git is the exact name. Errors: "Branch exists", "Folder exists", "Fetch failed: <reason>".
- **Remove a project.** It leaves binnacle's list only; the repository, its worktrees and files stay. The confirmation lists running sessions, which stop first, and, when the project has an archived worktree, says `Archive marks of its worktrees are forgotten.`
- **Remove a worktree.** A confirmation that lists its running sessions; they stop first. A worktree with uncommitted changes cannot be removed: binnacle never forces git. The dialog says "Commit or discard the N changed files first" and offers only Close. Under that line the dialog lists up to five of the changed paths, each on one line, and `and N more` when there are more.
- **Session lifecycle.** starting → working / waiting for input → ended or error. An ended or error tab keeps its history read-only and can be closed.

## States the design must cover

Each state below needs its own screen or banner, showing the reason in words:
- **Session refused at start.** A settings file sets a forbidden `env` (such as `NODE_OPTIONS`). Show the file path and the variable name. There is no Retry and no automatic restart; after fixing the file, the owner opens a new session. One exception is a click, not a restart: a refusal over a value the owner had not confirmed shows **Start again** once no value of that kind waits and the session limit allows one more; it closes the refused tab and opens a new session in its place. The refused tab has `Close this tab`. Before any start, the empty session area says when a waiting confirmation will refuse a new session.
- **Session stopped mid-run** by the settings watcher, for the same reason. The tab keeps its history, read-only.
- **Restored after a relaunch.** Tabs that were open at quit come back ended and read-only; a chat shows its saved history with the footer "Chat ended · read-only". Nothing runs until the owner presses `Resume chat` or `Resume session`. A refused resume opens the usual refused tab and leaves this one.
- **Composer menus.** `/` as the first character lists claude's slash commands (name, argument hint, description as plain single-line text); `@` at the start of a word lists the worktree's files. Arrows move, Enter or Tab inserts, Escape closes; a command typed in full is the first row, and Enter then sends it instead of inserting it; while a Korean syllable is being composed none of these keys act. The file menu shows "Listing files…", "No file matches", "Files not listed: <reason>", "Only <count> of this worktree's files are searched" (the count searched) or, when the list was cut and nothing matches, "No file matches. Only <count> of this worktree's files are searched". With only a note showing, Escape closes it and Enter sends. A pick only edits the message box. `/clear`, `/reset` and `/new` are not listed and not sent: the box shows "Not sent: /clear, /reset and /new start a new claude conversation inside this tab, which binnacle cannot follow. Open a new chat instead."
- **Find in chat.** `⌘F` on a chat tab opens a bar above the messages: the query, `2 of 5` or `No results`, previous, next and close. Enter goes to the next match, Shift+Enter to the previous, Escape closes. The current match has a solid sky outline and the others a dashed one; no colour alone carries it. Tool input and output are searched too: the current match opens its folded group and each tool call whose input or output holds the text when the call's own line (tool and summary) does not show it already, and marks those calls with a sky bar on their left edge. A match past the first 200 lines of output says so under the output and points to `Show full output`. On a terminal tab `⌘F` opens the same bar over the top right of the terminal, labelled `Find in terminal`: matches are highlighted in the terminal and its scrollback, with `2 of 5`, `No results`, or at 1,000 matches `2 of 1000 or more`; Escape closes it and returns focus to the terminal.
- **Command palette.** `⇧⌘P` opens a centred dialog: a text field and a list of menu commands with their shortcuts, Add Project, `Go to worktree: <project> / <branch>` and `Go to tab: <label> in <project> / <branch>`. While the field is empty, the list starts with the sessions that need the owner, in the order of Next Session Needing You, each row saying why: `Needs your decision: Chat 1 in web-app / feat-login`, `Finished a turn, unseen: …` (an Agent Terminal, whose waiting is estimated: `Waiting for input (estimated), unseen: …`), `Ended, unseen: …`, `Refused at start: …`. A status mark inside a branch or folder name is written as its code point, `[U+25CF]`, so a name cannot pass for a mark, and so is an invisible or direction-changing character, `[U+202E]`. The palette lists `Settings…` only while no sheet is open beneath it (another sheet holds Settings back until it closes), and `keel Setup and Updates…` only while neither keel Setup itself, an app sheet (New worktree, Remove project and the like) nor a first-launch confirmation sheet (data folders, plugin directories, credential helper) is open; an app sheet holds keel Setup back until it closes. Right after launch, until the data folders are known to be confirmed and keel has been read, it lists neither, since either would only open later.
- **Next session needing you.** `⌘J` (Window → Next Session Needing You) selects the worktree and the tab of the next session that needs the owner, across projects: sessions with an open permission card or question first, then unseen sessions, then refused or stopped ones, each group in sidebar order. Pressed again it moves on and wraps. With none, or only the one on screen, nothing changes and a status line under the title bar says `No other session needs you: no open card, unseen session or refused start.`, until it is dismissed or the selection changes. Enter runs the highlighted row; Escape or a click outside closes. Every typed word must appear in the entry's whole text, or in a worktree's folder path; every match is listed and the list scrolls with the arrow keys. It holds no approve, push, merge, remove or close action. While Settings or a sheet is open beneath it, it leaves out New Agent Terminal, New Chat, New Shell, Previous Worktree and Next Worktree, which would not run there; those and Close Tab, Next Tab and Previous Tab do nothing from the menu or the keyboard while a sheet, Settings, the palette or a dialog is open. It also lists `New Worktree in <project>…` for each project without a problem, which opens that project's new worktree sheet; in a window narrower than 900px, where the sidebar is a rail, this is the way to it.
- **Hooks turned off.** A settings file sets `disableAllHooks`: a new session is refused like any start without keel, naming the file; a running one admitted with keel stops with "disableAllHooks in <file> turns every hook off, keel's included".
- **Session cap reached.** `[+]` is disabled and shows how many run and what the cap is. With no tab open, the empty session area's three buttons are disabled with the same text as their tooltip and under them. New Shell, New Chat or New Agent Terminal from the menu or the keyboard, and `Resume chat` or `Start again` on an ended tab, show "8 sessions are running, the most binnacle starts. Close a tab to start another." in the session error line; the line goes away once fewer sessions run than the cap.
- **Memory budget.** First a warning. When the budget is exceeded, the renderer reloads; afterwards, say that it reloaded and why ("Renderer reloaded: memory exceeded 1.50 GB").
- **Dev build.** No session runs on a gated repo: new ones are refused and none is shown as running, with a note that only the packaged build may host them.
- **keel data directory changed** since the last launch: a warning in the title bar.
- **Restart limit reached.** A failing session hit its restart cap or backoff; show the count and the last error, and leave it stopped.
- **Registry changed.** The repo's registry row differs from what binnacle saw before (an agent can edit it); a warning in the gate panel, with the old and new values.
- **Gate unknown.** `check` failed or exited with a code other than 0 or 1. Show "unknown", never green.
- **Empty states:** no projects, no worktrees, no sessions, no worktree selected, an empty approval queue, a diff with no changes.

## Size and long content

- **Long chats** use a virtualized list. Scrolled up, a "Jump to latest" control appears.
- **Tool output** is collapsed by default. Expanded, it shows the first 200 lines and a "Show full output" control that opens a read-only scrolling view.
- **File edits** in chat draw their first 200 lines; past them a line says how many are not shown, and "Show all" opens the whole change in the same read-only view.
- **Diffs:** by default the diff shows the file list, grouped under Staged, Unstaged, Untracked and Committed with counts (Unstaged also says how many of its files are partly staged, "UNSTAGED 152 · 1 partly staged"). A file git lists as unmerged during a merge is under Unstaged with the mark `conflicted` in its row, and a file whose deletion is staged or unstaged has the mark `deleted` (`partly staged · deleted` when a staged change is under it); a deletion already committed on the branch has no mark. A file removed from the index but kept on disk (`git rm --cached`) is listed twice, as a staged deletion and as untracked, and each row opens and shows its own diff. A staged rename shows there as a deleted file under the old name plus a new file under the new one (the diff is read without rename detection), and as one entry in the Gate panel's changes count. The drawer expands one file at a time. "All files" shows every file's diff one under another under a header that stays in view, reading each file only as it comes near the view (at most 3 reads at once, at most 24 files and 40000 lines kept); a tracked file over 400 lines starts folded to its header. With more than 12 files a filter box narrows both views by path. An invisible or direction-changing character in a path is drawn as its code point, `[U+202E]`, in the file row and the names read by a screen reader, and the filter finds the path by what is drawn or by the exact text. A binary file shows "binary file changed". An empty diff says "No changes against <base>".
- **Many projects:** the sidebar scrolls; projects collapse. Projects and worktrees are read again when the window gains focus, at most once every 5 s, so a worktree made or removed in a terminal shows up without a restart. A worktree git no longer lists stays, marked `git no longer lists this worktree`, while one of its sessions runs; a re-read never stops a session.

## Layout, theme and accessibility

- **Narrow windows.** Center column at least 440 px. Below 1100 px window width, the gate panel collapses to a toggle that shows the gate badge. Below 900 px, the sidebar collapses to its marks.
- **Dark and light themes.** Both meet WCAG AA: text at least 4.5:1, including muted "unverified" text, and at least 11 px.
- **No state by color alone.** Every badge has text and every mark has a shape.
- **Keyboard.** Every action works from the keyboard, with a visible focus ring. Focus order: title bar, sidebar, tabs, session, diff, gate panel. The designer proposes shortcuts for: switch worktree, switch tab, new session, focus the input, toggle the diff, toggle the gate panel.
- **VoiceOver.** Each worktree row reads as, for example, "feat-login, waiting for your input, gate: needs approval", with "has an unseen session" after the activity when one is unseen; an unseen tab reads "Chat 1, waiting for input, unseen". A session title, when there is one, is read last, as "session title: …".
- **Korean input.** Enter during IME composition never sends. The composition underline shows in chat and in the terminal.

## Not yet in DESIGN.md

These lines go beyond reviewed DESIGN v0.5 and need a matching DESIGN line or the owner's decision:
- an agent terminal's PTY runs `claude` directly, never a shell (a shell tab is its own kind, DESIGN "Shell tab");
- first launch asks the owner to confirm the data directories once;
- a worktree with uncommitted changes cannot be removed (follows from the git allowlist, which has no force);
- the markdown renderer cannot draw badges, cards, buttons or trust marks (Rule 8);
- the gate badge list and its order, and the activity mark order (● before ▲ before ◌);
- removing a project from binnacle's list (DESIGN §3 names only worktree removal);
- first launch reporting a missing `keel` or `claude` and the path searched (DESIGN §5 pins the paths);
- where the previous data directories and registry rows are kept for the change warnings (DESIGN §4 says the settings hold no paths or environment);
- the chat `Stop` control and IME Enter never sending;
- the `starting…` session state;
- recent denies jumping to their tab, and "(session closed)";
- notification wording and that a click only focuses;
- the approval dialog showing `keel evidence show --root <id>` and only a Close button;
- auto_merge chains staying in the queue while the registry row has changed;
- the Settings sheet (`⌘,`): theme, terminal font, font size, scrollback, terminal screen reader support, the editor for Open in <editor> (None, Visual Studio Code, Cursor or Xcode) and the in-app notice sound, with the binary paths and the chat permission mode shown read-only (DESIGN §10). When the sheet is taller than the window its body scrolls and its button row (`Reset to defaults`, `Close`) stays at the bottom in view.

## Rules the visual design must keep

1. **No action anywhere runs approve, push or merge.** The approval queue opens only the approval window.
2. **An agent terminal is never a shell, and a shell tab is never the place to approve.** An agent terminal runs `claude` directly and never shows a shell prompt, even after it ends. A shell tab is a separate kind the owner opens by name; it looks different (`$` on its tab, the label `Shell N`) and says that keel does not check it. The approval window still tells the owner to type `keel approve` in macOS Terminal: the renderer draws the shell tab and can send keys to it, so a shell tab is not an owner-only place.
3. **Badges, the approval queue and the panel are display-only.** Nothing may look like a basis for approving. The app uses no `✓` and no success green on gate data, the registry or the data directories; in a diff, green and red bands mark added and deleted lines and say nothing about approval. Green marks only a state of this machine that binnacle measured itself (a passing keel setup check), never a claim about work.
4. **Three trust levels look different**, and none of them may look like proof, since the renderer is untrusted. None uses success green.
   - keel reports an approval: only `approved` from `show`. A neutral outline, a key glyph and the words "approval recorded". Its absence is plain text, "no approval recorded", with no glyph.
   - keel's judgment: the verdict, readiness, `ungated`, `unknown` and denies. Plain text; color only for problems and owner action (`NEEDS_FIXES` rose, `needs approval` amber, `unknown` and `ungated` gray).
   - unverified: scores and counts, and the Git section (branch names and commit subjects are written by whoever committed). Muted italic with the word "unverified", still at least 4.5:1 contrast.
5. **Blocked cards and permission cards are never confusable,** even in grayscale. A blocked card has a heavy border, a shield glyph, the header "BLOCKED BY KEEL · read-only" and no buttons. A permission card has a light border and three buttons.
6. **Korean input works** in both terminal and chat.
7. **Full width at every monitor size.**
8. **Agent content never looks like app chrome.** Messages render only inside message blocks. Markdown cannot produce badges, cards, buttons, trust marks or the blocked-card frame. App cards sit outside message blocks. Question options are answer chips, not primary buttons; even an option that says "Approve" only sends that text to Claude.
