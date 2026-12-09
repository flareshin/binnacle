# binnacle — Initial UI Layout & Visual Design (v0.2)

Based on [SCREENS.md](SCREENS.md) and [DESIGN.md](DESIGN.md) v0.5. Rule numbers (#1–#8) refer to SCREENS.md "Rules the visual design must keep". Prototype: [ui-prototype.html](ui-prototype.html).

---

## 1. Window & Grid Architecture

- **Full-width macOS desktop frame (`100vw × 100vh`)**: zero side margins at every monitor size (13" laptop to 32" 6K display).
- **Window background**: the native window is painted in `--bg-app` of the current theme (`windowBackground.ts`, kept equal to the CSS value by a test) and repainted when the theme changes, so the area a resize uncovers before the page redraws is not white in the dark theme (the painted colour was checked in a hidden window; the owner saw the trail gone in a live resize on 2026-12-08).
- **Window place**: the main window opens where it was last left. Its normal bounds are saved to `window.json` in the data folder 400 ms after the last resize or move and once more on close (`windowBounds.ts`). A stored place is used only when its title bar is reachable on a display that is connected now; otherwise the size is kept and macOS places the window. A stored size under the minimum, or a file that is not four whole numbers, gives the default 1440 x 900. Opening the app a second time starts nothing new: the one window leaves the Dock if it was minimized and comes forward.
- **Selection at launch**: the worktree and the session tab that were selected at quit are selected again when they still exist. Main keeps them in `state.json` (`selection`) as the worktree path and the session id, because worktree ids are new at each launch; the window sends only the ids it shows (`ui:selection`), and main turns the id into a path itself. A stored worktree that is gone gives the first worktree and its first tab, as before; a tab that is gone gives the worktree's first tab. The window picks no default until main has read the stored selection, so the default cannot overwrite it.
- **Help menu**: `Report a Problem…`, then three entries that each only show a place in Finder: the log file, the data folder and the third-party notices (`finderPlaces.ts`). An entry whose file is not written yet opens its folder. `Report a Problem…` opens the binnacle bug form on GitHub in the default browser with the app version, the macOS version and the chip filled in; main builds the link from its own facts (`problemReport.ts`) and nothing comes from the window. It is the only page main opens; the window itself still cannot open a page or navigate.
- **Menus**: the app menu has About (name, version and the licence from `package.json`; there is no author there, so no copyright holder is shown), Check for Updates…, Settings…, keel Setup and Updates…, Services, Hide, Hide Others, Show All and Quit. File has Close Tab. Edit has Undo, Redo, Cut, Copy, Paste, Select All and Find…. View has Command Palette…, Toggle Diff, Toggle Side Panel, Show Gate, Show Delivery, Show Artifacts, Actual Size, Zoom In, Zoom Out, Theme and full screen. Window has Minimize, Zoom, New Agent Terminal, New Chat, Focus Input, the worktree and tab steps, Select Tab and Bring All to Front. Zoom acts on the main window only, half a level a step, three levels at most either way; the confirmation and approval windows are never zoomed, because main sizes them by counting lines. The terminal refits on the resize the zoom causes (read from the source, not run).
- **Dock badge**: the number of things waiting for the owner: each chain in the approval queue, plus each running chat with a permission card or question not answered yet. It is cleared at zero. An agent terminal is not counted, because binnacle cannot see a prompt inside it.
- **Title bar (`36px` height)**:
  - Left: macOS traffic lights, the `binnacle` wordmark, and a `DEV BUILD` pill shown only in unpackaged dev builds.
  - Right:
    - Data directory chip `data: <data dir> (login shell)` with a **neutral mark, never a check or a colored dot**, since login-shell rc files are untrusted. Its popover lists `KEEL_DATA_DIR`, `KEEL_OVERLAY_DIR` and `CLAUDE_CONFIG_DIR`. It turns into the `data ! changed` warning when any of them changed since the last launch. The popover title names the shell and the startup files read; under it one sentence says the values are read from the login shell's startup files, which any program can edit, and that binnacle cannot check them (the word `untrusted` is not shown).
    - Memory chip (`412 MB`), which opens the per-process breakdown.
- **Three-column split (`height: calc(100vh - 36px)`)**:
  1. **Left sidebar (`248px`, resizable `210–320px`)**: the projects and worktrees tree, with the approval queue pinned at the bottom.
  2. **Center workspace (`flex: 1`, min `440px`)**:
     - session tab bar (`38px`);
     - session canvas (`flex: 1`, agent terminal or chat);
     - diff drawer at the bottom (`32px` collapsed; expanded it is drag-resizable while files are listed, from `220px` up to the center column less the `38px` tab bar (`--tabbar-height`) and a `148px` strip of the session, which holds the empty session area's heading, a two-line warning and its start buttons, and one line tall otherwise; `Tallest` in its header switches between the dragged height and that largest one; the dragged height is kept in `state.json`).
  3. **Right gate panel (`288px`, resizable `248–360px`)**.
- **Narrow windows:**
  - Below `1100px` window width, the gate panel collapses to a `32px` rail. The rail shows the gate badge and a toggle that opens the panel as an overlay. For a worktree whose folder is not there it shows no gate code and names `folder not there` instead of a gate state, as the sidebar and the sidebar rail do.
  - Below `900px`, the sidebar collapses to a `56px` rail. Each project opens with a short marker, its chevron and the first two characters of its name in the sans font (tooltip: the project name), and a rule separates one project from the next. The marker is a disclosure button like the project row: it collapses and expands the same project, and a collapsed project is that one entry, with `●` when a worktree in it waits for input and the selected look when it holds the selected worktree. Under an expanded project's marker each worktree shows its activity mark and a two-letter gate code, with the full text in a tooltip: `??` unknown, `UG` ungated, `NF` NEEDS_FIXES, `NA` needs approval, `SA` signed approved, `AM*` auto-merge PASS, `PR*` push-ready, `NR` not ready, `NK` ungated because keel is not installed, `KD` ungated because keel's link drifted. No code is a bare `--`, which would read as a missing value.

---

## 2. Visual System

Dark and light themes, macOS native, `SF Pro Text` and `SF Mono`. **No claim about work is green** (Rule #3): no `✓` or green on gate data, the registry or the data directories, and no `✓` or green verdict on a diff, because the renderer is untrusted and a green mark there would read as proof that work passed or was approved. A diff is the one place a green band appears, and there it says only that git lists the line as added: added lines sit on a green band and deleted lines on a red band, the way a diff is drawn everywhere else, and neither band says anything about whether the change passed or was approved. Green is allowed for one kind of claim only: a state of this machine that binnacle's main process measured itself. Today that is a passing keel setup check, where the mark and the word `pass` are green; the label stays neutral and the word always accompanies the color. The sheet shows `checked HH:MM` under the checks, since a measurement is true only as of its time. A healthy state adds no green chip or badge anywhere else. `tests/no-success-green.test.ts` lists every selector that may use the `green` token and fails on any other. The one other green is counted there too: the ANSI `green` and `brightGreen` entries of each terminal theme (`src/renderer/terminal/theme.ts`, two per theme). They only colour what the agent itself prints in its own terminal, so they make no claim of binnacle's. `✓` / `✗` appear only as tool-call results in chat, in neutral text color.

### Color tokens (all text tokens ≥ 4.5:1, measured on the base background)

| Token | Dark (on `#0D1119`) | Light (on `#FFFFFF`) | Used for |
|---|---|---|---|
| text-primary | `#E6EDF3` (16.0:1) | `#1F2328` (15.8:1) | body text |
| text-secondary | `#A9B4C2` (9.0:1) | `#424A53` (9.0:1) | labels, neutral badges |
| text-muted | `#7D8590` (5.1:1) | `#59636E` (6.1:1) | unverified data, hints |
| rose | `#F87171` (6.8:1) | `#B42318` (6.6:1) | `NEEDS_FIXES` |
| amber | `#F59E0B` (8.8:1) | `#9A5B00` (5.4:1) | `needs approval`, warnings |
| sky | `#38BDF8` (8.8:1) | `#0969DA` (5.2:1) | waiting for input, permission card |
| gray | `#9CA3AF` (7.4:1) | `#59636E` (6.1:1) | `ungated`, `unknown` |
| crimson | `#EF4444` (5.0:1) | `#B42318` (6.6:1) | blocked card, errors |
| indigo | `#A5B4FC` (9.5:1) | `#4F46E5` (6.3:1) | question card |
| green | `#3FB950` (7.4:1) | `#116329` (7.4:1) | a passing keel setup check, nothing else (Rule #3); added diff lines have their own three tokens (`--diff-added-bg`, `--diff-added-mark`, `--diff-added-bar`) |

Minimum text size is `11px`. Opacity is never used to mute text; muted text uses `text-muted` at full opacity.

Every modal backdrop (each sheet, the command palette and the full tool-output viewer) dims the window with one token, `--scrim`: `#1F2328` at 55% in light, which takes white to about `#848689` and leaves the sheet surface at least 3:1 from the dimmed window, and `#010409` at 60% in dark. A test in `tests/renderer-style-guard.test.ts` holds every `::backdrop` to the token and checks both figures.

### Trust-tier visual grammar (Rule #4)

None of the three tiers may look like proof, since the renderer is untrusted. None uses green. The keel setup checks are outside the tiers: they state what binnacle measured on this machine, not what keel says about work.

| Tier | What belongs here | Treatment |
|---|---|---|
| **1. keel reports signed** | Only `approved` from `keel evidence show` (approval or promote evidence) | Neutral `1px` `text-secondary` outline, a key glyph, the words `signed approved`. Its absence is plain text `signed not approved`, no glyph, no outline. |
| **2. keel's judgment** | Verdict (`PASS`, `NEEDS_FIXES`), `needs approval`, `push-ready*`, `not ready`, `auto-merge PASS*`, `ungated`, `unknown`, why-not-ready reasons, recent denies, the blocked card | Plain text or a `1px` pill. Color only for problems or owner action: rose, amber, gray. Everything else is `text-secondary`. |
| **3. Unverified** | Review scores, finding counts, test counts | `text-muted` italic, no fill, a trailing `unverified` tag in `11px` monospace. Never colors a badge. |

---

## 3. Two-Mark Worktree System (Sidebar)

Each worktree row keeps **session activity** (right of the name) separate from **gate state** (badge under the name). "Waiting for input" and "needs approval" never share a word, color or shape.

Between the name and the badge, a row shows the **title of the latest Claude Code session** run in that worktree folder: its custom title, else its generated summary, else its first prompt. The title is read from Claude's own session files, which an agent can write, so it is untrusted text and gets the unverified look (`12px`, `text-muted` italic, one line, ellipsis; the tooltip repeats the shown text). binnacle strips control, invisible and direction-override characters, removes the four state marks (signed, waiting, failed, working), and cuts the title at 80 characters. A worktree with no session shows no title line. Counted are the sessions Claude Code's `/resume` list shows, plus the Chat tabs binnacle itself opened in that worktree since it started, once a prompt was sent in them; the newer one gives the title. Other sessions started through the SDK or by a script are not counted, so a reviewer agent's prompt never becomes the title. No title is read when binnacle and its sessions use different Claude config dirs.

1. **Session activity mark (`8px`).** It sums up the worktree's sessions; the first that applies wins:
   - `●` waiting for your input: solid sky dot.
   - `▲` a session failed (error, refused at start, stopped by settings watcher, restart limit reached): crimson triangle; its tooltip reads `a session failed`, or `a session was refused at start` when a refusal is the only failure.
   - `◌` working: gray ring, slowly rotating (static when "reduce motion" is on).
   - none: no session is working, waiting or in error. An empty `8px` slot keeps alignment.

   A project row is a disclosure button: `▾` before the name while expanded, `▸` while collapsed (`aria-expanded`). A collapsed project row shows `●` when any of its worktrees waits for input, and, when it holds the selected worktree, the selected row's background and border, a muted mono line `⎇ <branch>` under the name naming that worktree, and "holds the selected worktree <branch>" in its accessible name; it stays collapsed. The collapsed projects are kept by project folder in `state.json` and survive a relaunch; the `56px` rail collapses and expands the same projects. The project name shares its line only with `+` and `×`, which stay in view, and truncates with an ellipsis; the project badge (or `checking…`) sits on its own line under the name. At the default `248px` sidebar the name gets about `149px` (about 22 characters) and at the narrowest `210px` about `111px` (about 16), where it had about `84px` and `46px` next to an `ungated` badge before; the longest badge, `ungated (keel not installed)` (`160px` as a pill), fits its own line at both widths (`211px` and `173px`) and would ellipsize past that, its tooltip giving the meaning. A project whose folder cannot be read shows one short line under its row (`The folder is not there`, `Not a git repository` or `Git failed`) that ellipsizes instead of wrapping; the path is in its tooltip and accessible description. A project with a problem has no `+`. A worktree that git no longer lists but that still has a running session keeps its row with the muted line `git no longer lists this worktree` (tooltip: its sessions keep running and the row goes away once none is running) and no `×`; the session area shows the same note above the tabs. A worktree whose folder is not there (deleted or moved outside binnacle; only a folder that does not exist counts, not one that cannot be read) keeps its row with the muted line `folder not there` (tooltip: `<path> is not there`) and `folder not there` in its accessible name, and keeps its `×`. When git no longer lists it either, both lines show and there is no `×`. The mark is read whenever main re-reads the project: at launch, when the window gains focus (at most every 5 seconds), and after a worktree is created or removed.
2. **Gate badge (text pill).** When several apply, the first in this list shows:

   | Badge | Meaning | Style |
   |---|---|---|
   | `unknown` | `check` failed | gray dashed |
   | `ungated` | repo not in keel's registry | gray dashed |
   | `NEEDS_FIXES` | latest review asks for fixes | rose outline |
   | `needs approval` | review PASS, not approved, not an auto_merge repo | amber outline, amber text (never sky) |
   | `signed approved` | `show` reports signed approval | tier 1: neutral outline + key glyph |
   | `auto-merge PASS*` | PASS in an auto_merge repo; not in the queue. `*`: until keel's `show` reports the registry flag, a repo whose registry row changed is treated as not auto_merge: it keeps `needs approval`, stays in the queue and gets a `registry !` mark | neutral outline |
   | `push-ready*` | `check` exit 0, push readiness only | neutral outline, superscript `*` with tooltip "merge readiness is not checked by keel yet" |
   | `not ready` | none of the above | neutral text, no outline |

`ungated` and `unknown` share one style; only the text differs.

When the `ungated` rows of a project share one `ungated` badge (plain, keel not installed, or link drift), the project row shows that badge once, on its own line under the name, and those rows hide theirs; a row with any other badge (`unknown`, a gated state, or a different `ungated` reason) shows its own, so one row that differs no longer brings a badge back under every row. A row whose gate is not read yet draws no badge line, and until every row of a project has been read once no row of it draws one: the project row shows `checking…` on that line while a row is unread and no shared badge is known. So rows keep their height while the gate is read at launch, and a project whose rows carry their own badges changes height once, not row by row. The rows' accessible names keep the gate text. A row whose folder is not there draws no gate badge at all, in the sidebar and in the `56px` rail (its code space stays empty and keeps the row's height), names no gate state in its accessible name, and is left out when the project waits for its rows to be read, so its height is the same before and after the badges settle; its `folder not there` line says why nothing can be read. The row whose folder is the project root carries the muted text `project folder` after its branch name, with a tooltip saying its other rows are worktrees made from it.

### Approval queue (bottom of the sidebar)
- Header: `Needs your approval in Terminal.app (N)`.
- Entries are plain text rows (`repo  chain-id · branch, branch`; the branches are the listed worktrees that wait on that chain, in the muted text colour). They have no button styling, no hover lift and no colored hover border; hover only underlines the chain id. A selected entry is never drawn as "done".
- Clicking an entry opens the approval window (§7).

---

## 4. Center Session Area & Chat Cards

### Tab bar
- Shows the selected worktree's sessions: `[Agent terminal 1]`, `[Chat 1]`, `[+]`. With no tab open there is no `[+]`: the empty session area is the one place to start a session, and when the last tab closes focus moves to its first enabled button. In a worktree whose folder is not there it moves to the statement that the folder is not there (focusable by script only), never to `Remove worktree…`.
- Each tab displays:
  - its kind icon (`>_` agent terminal, chat bubble);
  - its state: `starting…`, `◌` working, `●` waiting for input (sky), `■` ended (muted), `▲` failure (crimson); the state's word is in the tooltip and the accessibility label, with a distinct word per failure: `error`, `refused at start`, `stopped by settings watcher`, `restart limit reached`;
  - its memory (e.g. `118 MB`).
- `[+]` opens a two-item popover: **New Agent Terminal** | **New Chat**, the order of the empty session area's buttons, its notes and the File menu, with Agent Terminal first as `⌘T` is. While a confirmation waits, the popover starts with the same line the empty session area shows (`A new session is refused until you confirm …`), outside the menu items and named as the menu's description. At the session cap it is disabled and shows `8/8 running` inline and in its tooltip; with no tab open the empty session area's two buttons carry the same reason, disabled with it as their tooltip and with it under them.
- `Open in Terminal` and `Show in Finder` are disabled for a worktree whose folder is not there, with `The folder is not there` as their tooltip; an open that fails because the folder went away since the last read says the same instead of `macOS could not open the worktree`.
- A worktree whose folder is not there gets no new session: the empty session area shows `This worktree's folder is not there. It was deleted or moved outside binnacle, so no session can start in it.`, the path once under it in mono, and `Remove worktree…`, which opens the removal sheet (not for the project folder, nor for a worktree git no longer lists). With tabs open the same lines show above the canvas and `[+]` is disabled with `The folder is not there`, and an ended tab offers no `Resume`. Main refuses a start or a resume there too, with the same text, even before the next re-read marks the folder. The Gate, Delivery and Artifacts tabs and the diff drawer show only `The folder is not there`, plain, with no keel or git line; the drawer reads nothing and does not poll until the folder is back.
- A tab's close button and File → Close Tab (`⌘W`, the selected tab) take the same path. A tab whose session is working, or whose chat has a permission card or question not answered yet, asks first in a sheet titled `Close tab · <label>`: `<label> is working. Closing the tab stops it.` or `<label> is waiting for your answer. Closing the tab stops it.`, with `Cancel` (focused) and `Close Tab`. Any other tab, idle at its prompt or ended, closes at once. With no tab open `⌘W` does nothing; it never closes the main window. While any sheet, the command palette, Settings or another modal dialog (such as the full tool-output viewer) is open, `⌘W` and the next and previous tab commands do nothing. The owner window (approval and confirmation, section 7) is a second window, and `⌘W` there does nothing: it neither answers nor reaches Close Tab.

### Agent terminal (Rule #2)
- The PTY runs `claude` directly; no shell prompt is ever drawn.
- When `claude` exits, the PTY closes, the terminal goes read-only and a footer reads `Session ended (exit N)`. There is no input line.

### Chat cards (Rule #5, Rule #8)
- **Message.** It sits inside a message block with an author line (`Claude` / `You`). Markdown is rendered without raw HTML or remote images, and headings are capped at h3 size. The message first shows as plain text and is replaced by the drawn text when the parser answers, usually within a frame or two; a message the parser refuses or stops stays plain text. The sanitizer strips anything that would draw a badge, card, button, trust mark or the blocked-card frame.
- **Tool call card.** A compact collapsible row: `tool · Bash`, the command summary, `✓ 2s` or `✗ 1.4s` in neutral text, and an expand chevron. Expanded output shows the first 200 lines, then `Show full output`, which opens a read-only scrolling view. A card stays open or closed while it scrolls out of the list and back.
- **File edit.** A call to `Edit`, `MultiEdit`, `Write` or `NotebookEdit` whose input has exactly the tool's fields shows the change instead of the input text, on the tool call card and on the permission card: the file path in monospace, then the lines in the diff drawer's look, each with its sign (` ` unchanged, `-` removed, `+` added), on the same green and red bands as the drawer. Lines the old and new text share at the start and end are drawn unchanged; the rest is the removed lines, then the added lines. A `Write` reads as every line added, with a line saying the current file is not in the input; a `NotebookEdit` says which cell it replaces or inserts after. A `MultiEdit` heads each edit `edit 2 of 3`, and an edit that replaces every occurrence says so. The first 200 lines are drawn; past them a line says how many are not shown, with `Show all`, which opens the whole change in the read-only scrolling view. Under it `Show raw input` unfolds the input text as before, open when Find marks the call. A character that would be invisible or would reorder the line (C0 and C1 controls other than the tab, bidi controls U+202A–202E and U+2066–2069, zero-width and other default-ignorable characters, and every other format character (`\p{Cf}`), such as U+FFF9–FFFB, U+13430–1343F and the prepended concatenation marks U+0600–0605) is drawn as its code point, `U+202E`, in a small box with a `1px` amber border, in the path, in every line, in a note naming a notebook cell, in the target line above and in the card's summary; its accessible name is `invisible or direction-changing character U+202E`. A line under the path says once that the edit holds such characters. A carriage return that is the last character of a line (the CR of a CRLF ending) is not drawn and does not raise that line; a note says once `Lines end with CRLF.`, or, when the removed and added text differ, `Removed lines end with CRLF.` or `Added lines end with CRLF.` for the side that has them and `Removed lines mix CRLF and LF line endings.` or `Added lines mix CRLF and LF line endings.` for a side with both, so an edit that only changes line endings still shows the line removed and added. A side whose text holds no line ending takes no part. A carriage return anywhere else in a line is marked. U+200D between two emoji, U+FE0E or U+FE0F after an emoji, and U+FE0F in a keycap (`1️⃣`) are drawn as they are, so `👩‍💻` and `❤️` are not marked; U+200D or U+FE0F anywhere else is. `Show all` and the region's accessible name write the code point as `[U+202E]`. Any other shape, a delete in a notebook, or an input over 512 KB shows the input text as before.
- **Tool group.** Three or more tool calls in a row collapse into one row of the same shape: `7 tool calls · 1 failed · 1.6s` (or `· running…`), the tool names with counts in muted monospace, and a chevron. Expanded, it lists every call as its own tool call card. The failure count is neutral text. A message, a notice, a blocked card, a permission card (open or resolved) and a question always end a run, so none of them is ever inside a group.
- **Message box.** One bordered box, top to bottom: pasted image thumbnails (only when there are any), the borderless text area, and a footer row. The text area grows with its text, from three lines up to 40% of the window height, then scrolls; it has no resize handle. It keeps the usual 2px sky focus ring, drawn inside the box (offset -2px). The footer wraps: at narrow widths the buttons move to a second line and the selects keep their full width. Footer left: `model` and `effort` selects in 11px monospace. Footer right: the sign-in chip, `Stop` while a turn runs, `Send`. The chat pane has no header row. The first option of each is `default`; the model's default names the running model once a turn has reported it, and drops the name again when the model is changed. Effort lists only the levels the chosen model reports, and reads `not supported` when it reports none. An ended chat has no message box, so no selects and no sign-in chip of its own; the title bar chip stays. Until a turn reports the running model the default lists all five levels; an effort the reported model does not list is then cleared, when the report names a listed model or its resolved id.
- **Pasted images.** A paste that holds images adds 56px thumbnails inside the message box, above the text area, each with a remove button. A paste that holds an image is taken as images only: text in the same paste is not inserted. A paste with no image is untouched. PNG, JPEG, GIF and WebP, five at most, 5 MB each; a refused image says why in the inline error line. A sent message shows `2 images attached` in muted monospace, not the images.
- **Permission card** (interactive):
  - light `1px` sky border, a lock-open icon and the header `PERMISSION REQUEST`, followed by the target (`Edit src/gate/panel.ts`), then the input text, or for a file edit the change as above with `Show raw input` holding the input text, cut to 2000 characters with a line that says so, as on a card without a change;
  - actions: `[Allow once]` `[Allow for this session]` `[Deny]`, with no "Always allow". All three have equal weight; none is a primary or colored button;
  - when the card offers `Allow for this session`, one line in secondary text under the buttons says how narrow it is: `Allow for this session lets only this exact call run again without asking: the same tool with the same input.` A card with only `Allow once` and `Deny` has no such line;
  - after a choice it collapses to a read-only neutral line: `Allowed once`, `Allowed for this session` or `Denied`, with no `✓` and no color.
- **Blocked card** (read-only):
  - heavy `2px` crimson border on all sides, a shield glyph, and a diagonal-striped header `BLOCKED BY KEEL · read-only` whose text is `text-primary` (crimson text is under 4.5:1 on the dark stripe; the shield and the border carry the crimson);
  - content: the hook and rule id (`git-guard · F-force-push`) and the blocked command in monospace;
  - no buttons.

  It must stay distinct from a permission card in grayscale: heavy versus light border, shield versus lock-open, a striped versus a plain header, and no buttons versus three.
- **Question card:**
  - indigo `1px` border and the header `Question from Claude`;
  - options are answer chips (`Answer: "<text>"`), not primary buttons, plus a free-text reply;
  - a half-typed reply is kept while the card scrolls out of the list and back, for as long as the chat is open, in renderer memory only; it is dropped once the question is answered or cancelled;
  - after a choice it becomes a read-only line, `Answered: <text>`.
  - when the turn is stopped before a choice it becomes the read-only line `Cancelled: the turn stopped`, offers no answers, and no longer counts as waiting on the owner (Dock badge, Close Tab).
- **Input:**
  - a multiline box with `Send`, and `Stop` while a turn runs;
  - Enter while the IME is composing (`isComposing`) never sends;
  - the composition underline is visible in chat and in the terminal.
- **Width:** the message list and the composer fill the center column; no `max-width` (Rule #7).
- **Long chats** use a virtualized list. When scrolled up, a `Jump to latest` pill appears.

### Diff drawer
- A file list, then line diffs. Read-only.
- Added and deleted lines are coloured as in other diff views: an added line has a `4px` solid green bar (`--diff-added-bar`), a green band (`--diff-added-bg`) and primary text; a deleted line has a `4px` dotted crimson bar, a red band (`--diff-deleted-bg`) and primary text. The `+` and `-` signs and the solid and dotted bars carry the same difference without colour. Line numbers on both use the secondary text colour. The colour says what git lists as added or deleted, never that a change passed (Rule #3).
- **Line numbers.** Two muted columns before each line: the old number and the new one, counted from the hunk headers (an added line has only a new number, a deleted line only an old one, hunk and `\ No newline at end of file` lines none). They are drawn from attributes by CSS generated content, so a selection and a copy hold the diff text only. Their width follows the largest number shown.
- **Changed part.** When a run of deleted lines is followed straight away by a run of added lines of the same length, the lines are paired one to one and the part between their common start and common end is marked with a stronger band of the line's own colour (`--diff-added-mark`, `--diff-deleted-mark`) and semibold text. Lines longer than 1000 characters are not compared.
- **Header controls** while files are listed, at the right of the header line: `Prev file` and `Next file` open the previous or next listed file (wrapping at the ends; with none open, the first or the last), and so do `[` and `]` while focus is anywhere in the drawer; the row of the file opened scrolls into view and takes focus. `Wrap` (`aria-pressed`, off at launch, kept while binnacle runs) wraps long lines instead of scrolling sideways. `Tallest` (`aria-pressed`) makes the drawer as tall as it may be and, pressed again, goes back to the dragged height; a drag or an arrow key on the resize handle leaves it. The dragged height is saved to `state.json` (`diffDrawerHeight`) when a drag ends or 400 ms after the last arrow key, and read back at launch, clamped to `220–4320px` on read and to the window when shown.
- One file is expanded at a time in large diffs.
- **Show in Finder** under the open file's row shows that file selected in Finder (`/usr/bin/open -R`, as for a worktree). binnacle does not open the file itself: an agent can write `x.command`, `x.sh`, `x.app` or `x.terminal`, and opening such a file in its default app runs it. Main takes the worktree id and the listed path and refuses a path that is not in its last list for that worktree; a deleted file says `The file is not on disk (it was deleted), so Finder has nothing to show.`
- **Untracked files** show their content as added lines, numbered from 1, under the same 2000-line preview and 20000-line ceiling. Main reads the file through the Artifacts tab's guards (no symbolic link on the path, no hard-linked file, no path part that is empty, `.` or `..`, no `.asar` folder, nothing outside the worktree, no NUL byte); a refused file shows `Not shown: <reason>`. A file over 8 MB says `The file is larger than 8 MB; binnacle shows a new file's lines up to that size.`, and a folder git does not go into (a repository of its own, listed as `name/`) says so. An open untracked file is read again when its size or times change.
- Tracked files are listed before untracked ones, each group in name order with numbers by value (`f1`, `f2`, `f10`).
- A file diff cut at 2000 lines (or at the 20000-line ceiling of `Show full file diff`) ends with `Showing the first N of M lines.` and `Not shown: A added, D deleted.`, so a rewritten file whose shown part is all deletions says that its additions are below the cut.
- An open file is read again on each refresh; a fully shown one only when its counts or its file on disk (size and times) changed. Untracked files carry the same stamp.
- A binary file shows `binary file changed`.
- With no changes it shows `No changes against <base>`.

---

## 5. Gate Panel (Rule #3, Rule #4)

Rows are grouped by trust tier and use words only:

| Group | Rows (example) |
|---|---|
| Header | `GATE · feat-login`, `risk standard`, `gated yes` |
| Tier 1 | `signed not approved` (plain text; `signed approved` gets the key glyph and outline) |
| Tier 2 | `review PASS`, `chain r-11c0a9f2`, `links 2`, `tests recorded` |
| Tier 3 | `score 91 unverified` |
| Why not ready | `· approval missing*` |
| Recent denies | `10:42 F-force-push → Chat 1`. Clicking jumps to that tab; if the tab is closed, the row says `(session closed)` and does nothing. |
| Footer | `registry unchanged`, `checked 10:43`; while reading, rows show `checking…` |

- An ungated repo shows `ungated: this repo is not in keel's registry` and no evidence rows.
- When no worktree is selected, the panel shows `Select a worktree`.

### Side panel tabs

The panel has three tabs, `Gate`, `Delivery` and `Artifacts`, in one tab list above the panel body (arrow keys move between them and show the one focused; one tab stop). `⇧⌘G` Toggle Side Panel opens or closes the panel on the tab shown last. View → Show Gate (`⌥⌘1`), Show Delivery (`⌥⌘2`) and Show Artifacts (`⌥⌘3`), also in the command palette, open the panel on that tab, as an overlay below `1100px` as the toggle does; with the panel already open on that tab they leave it open.

### Artifacts tab

- **Title** `ARTIFACTS · <worktree>`, then a search field `Filter by path` and `Refresh` in one row. Typing filters the list by path, any letter case, 250 ms after the last key; each worktree keeps its own filter, which stays while the list refreshes, after `Back` and when another side-panel tab is shown. A file open in the detail is found by its own path, so a filter that would hide it does not close it or mark it gone. With a filter on and nothing matching: `No result file path contains "<text>".` With a filter on and files matching, a count line sits under the filter: `1 file matches`, `<n> files match`, or `<n> or more files match` when main cut the list (at 200 rows, or at the 2,000-path cap), so it never claims an exact count it does not have. A filtered list over the cap says `Showing the <n> newest files whose path contains "<text>"; the rest are not listed. Type more of the name to narrow it.`; an unfiltered one ends its note with `Type part of a name in the filter to find an older one.`
- **List.** One row per file, newest first: the path relative to the worktree in mono, cut in the middle when the panel is narrow (the start of the path gives way with an ellipsis, the end of the file name stays), and under it `markdown · 12.3 KB · 10:42` in muted 11px (type, size in B, KB or MB at 1024, and the local time when modified today, else the date `2026-12-07`). The tip shows the full path and `modified <date> <time>`. Up and Down (and Home, End) move between rows, Enter or a click opens one; the list keeps one tab stop. When more files exist than are listed: `Showing <n> of the changed files, newest first; the rest are not listed.` under the list, with the number of rows shown (200, or fewer when more than 2,000 changed paths were found).
- **Above the list**, while it has rows: `New or changed documents and images in this worktree show here until they are committed.` in the muted note style.
- **Empty:** `No result files yet. New or changed documents and images in this worktree show here until they are committed.` **Reading:** `reading…`. **Failed:** `Files could not be listed: <reason>` in the rose inline-error style.
- **Detail.** `Back` and `Refresh`, the full path in mono (a very long path scrolls in its own box of at most three lines), `Unverified file from the worktree` in the unverified style, under it `An agent may have written it. binnacle shows it and decides nothing from it.` in muted 11px, the type, size and time line, then the content in a bordered box that fills the rest of the panel and scrolls by itself (it takes focus for keyboard scrolling): markdown drawn as in chat, text as a `pre` that wraps long lines, HTML and SVG as a picture (below), an image fitted to the width, with a checker of two neutral tones behind the image only. Markdown too long (over 96 KiB), too dense (one paragraph, item, heading or cell with more than 48 emphasis, code, link or image delimiters; a run of more than 1024 characters without a space; tables of more than 16384 cells in all, each counted as the header's columns times the lines up to the next blank line) or nested too deep to draw, or one still being read after a quarter of a second or stopped at 0.4 s on two tries, or one whose drawn text would be more than twice its source plus 16 KiB or more than 24,576 elements, or one in a window that could not start its parser, is shown as source with `Shown as plain text: this markdown is past a limit binnacle sets for drawing it.` under it; a chat message the same guard refuses is shown as plain text. While the parse runs, markdown shows as its source in the same box without that line, and the drawn view replaces it when the answer arrives. Refresh, or opening the file again, tries a file shown as plain text once more. A text cut at 1 MB adds `Showing the first 1 MB; the rest of the file is not shown.`. A refusal reads `Not shown: <reason>` and a failure `Could not be read: <reason>`, both in the inline-error style; a file gone from the list on Refresh reads `Not shown: This file is no longer among the new or changed files of this worktree.`; when the list itself could not be read, the detail shows `Files could not be listed: <reason>` instead. The path and the content can be selected and copied.
- **Rendered view (HTML and SVG).** Under the type line, a two-button control `Rendered | Source` in the panel-tab style (`aria-pressed`, `Rendered` first and pressed when the file opens), and `Larger view` as a link button at the right of that row while a picture is shown. Rendered: the picture main drew at the content box's width (an HTML page in an 800 px high viewport, so a short page shows its background below it), shown at its CSS size in the same bordered box, which scrolls both ways; its alt text is `Rendered picture of <path>`. Under it, muted: `Drawn with scripts off and every request refused, so a page that needs them can look bare. To select, search or hear the text with VoiceOver, use Source.` A picture cut at binnacle's size caps adds `The picture stops at the size binnacle draws, so the bottom or the right side of the page is not in it; Source shows the text, up to its first 1 MB.` Beside a picture of a file whose source was cut at 1 MB: `The picture is drawn from the whole file; Source shows only its first 1 MB.` While the picture is drawn the box shows `drawing…`. A refused or failed render shows the source as a `pre` with one muted line, `Not rendered: <reason> Showing the source.`; the reasons are `The file is larger than 4 MB; binnacle renders HTML and SVG files up to 4 MB.`, `The page took longer than 5 s to draw, so binnacle stopped it.`, `The page drew nothing.`, `The picture is larger than 16 MB.`, `The page's process ended (<reason>).`, `A newer render request replaced this one.`, `Rendering stopped because the window closed.`, `The file changed between reading its source and drawing it; Refresh shows both from one version.` (the picture and the Source text came from different versions of the file), a file-read refusal as for any artifact, and a failure's own message. Source: the escaped text as before, with the 1 MB cut line when cut. `Larger view` opens a modal dialog in the full-output style (its header has the path, `Unverified file from the worktree`, the muted note above and `Close`) with a picture drawn at the dialog's width (90 % of the window, at most 1200 px), at its CSS size, scrolling; Escape or `Close` closes only the dialog. The picture follows the app's theme when the page has dark and light rules. It is drawn when the file opens and on `Refresh`, not by the list's timer; switching views draws nothing.
- **Keys.** Opening a row from the list moves focus to `Back`; Escape anywhere in the detail, or `Back`, returns to the list with focus on that row; when that file has left the list, focus goes to the first row, or to `Refresh` when the list is empty. Showing the tab again with a file still open does not move focus out of the tab list.
- **Refresh.** When the tab is shown, when the selected worktree changes, on `Refresh`, and every 15 s while the list is shown; the detail is not re-read by the timer, only by its `Refresh`, so a file being read does not jump. A reply for a worktree that is no longer selected, or older than the last request, is dropped. The open file stays open while binnacle runs: showing another tab, or another worktree, and coming back shows it again, unless a file was opened in the other worktree meanwhile (one open file is kept, with its worktree).
- No `Reveal in Finder` and no `Open with` in this version.

---

## 6. Flows

| Flow | Surface |
|---|---|
| First launch: `keel` or `claude` missing | A full-window setup screen. It names the missing binary and the path searched, and links to the install page through the external link confirm. It says binnacle looks for the binary only when it starts and has one button, `Quit binnacle`. |
| First launch: data directories | A one-time sheet listing the three directories with neutral marks, each with a muted line saying what it holds (keel's own logs and records; keel's owner overlay, including its registry of gated repos; Claude Code's settings and saved sessions); an unset `CLAUDE_CONFIG_DIR` reads `not set: Claude Code uses ~/.claude`, a dropped one `not used: Claude Code uses ~/.claude`; `Use these` / `Quit`. |
| Add project | macOS folder picker; inline errors with the folder: `Not a git repository: <folder>`, `Already added: <root>. It is selected now.` (that project's folder row is selected; without a row to select the last sentence is left out, and the line goes away when another worktree is selected), `Git failed: <root>`. |
| Add worktree | A sheet with base branch (fetched remote branches), new branch name and folder preview. The base starts on the branch `origin/HEAD` names, else `origin/main` or `origin/master`, else the remote copy of the branch the project folder has checked out (only the remote named `origin` is considered); without a remote, on that checked-out branch; else on the first one listed. Errors: `Branch exists`, `Folder exists`, `Fetch failed: <reason>`. |
| Remove project | Leaves binnacle's list only; repository and files stay. Confirmation lists running sessions, which stop first. |
| Remove worktree | A confirmation listing running sessions, which stop first. With uncommitted changes: `Commit or discard the N changed files first` and only `Close`, with up to five changed paths in mono under it and `and N more` past five; binnacle never forces git. A worktree whose folder is gone (deleted or moved outside binnacle) reads `The folder is not there. Removing drops git's record of this worktree; the branch <branch> stays.` and offers Remove worktree; the removal runs `git worktree remove` on that one entry, never `git worktree prune`. When the folder exists but its status cannot be read: `Could not read the worktree status` and only `Close`. |
| Session lifecycle | `starting…` canvas, then working or waiting, then ended or error with read-only history and a close button on the tab. |

---

## 7. Required States & Owner Windows

All 10 states from SCREENS.md, plus the surfaces main draws:

**Update banners.** Above the session area, amber, one line each: `binnacle <version> is ready. Restart to update.` with **Restart to Update**, and, when the last install did not finish, `The update could not be installed: <why>` with **Dismiss**. The second stays across launches until Dismiss or a manual check; Settings shows the same line under the update status.

1. **Session refused at start (forbidden `env`).**
   - A centered crimson-bordered panel replaces the empty canvas. It shows the settings file path (e.g. `.claude/settings.local.json`) and the variable (`NODE_OPTIONS`).
   - Text: `No Retry and no automatic restart. After fixing the file, open a new session.` When the finding is plugin directories the owner has not confirmed, the fix is a confirmation, so the text is `No Retry and no automatic restart. Confirm the value in the confirmation sheet, or change the file, then open a new session.` While that value still waits for confirmation the panel also has one button, `Open the confirmation sheet`, which shows the sheet again after "Not now"; it confirms nothing by itself. Once no value of that kind waits (confirmed, or removed from the file) and the session limit allows one more, the card replaces that text with `That value no longer waits for your confirmation. Nothing restarts by itself: Start again closes this tab and opens a new session in its place.` and shows a **Start again** button; it is a click, never automatic. Every refusal card without `Start again` also has `Close this tab`, which closes the refused tab the way its `×` does.
2. **Session stopped mid-run (settings watcher).** A sticky banner reads `Session stopped by settings watcher · NODE_OPTIONS in .claude/settings.local.json`. History stays read-only and the input is disabled.
3. **Session cap reached.** `[+]` is disabled and shows `8/8 running`.
4. **Memory budget.**
   - Warning: an amber banner, `Memory high: 1.42 GB / 1.50 GB budget`.
   - After a reload: a dismissible banner, `Renderer reloaded: memory exceeded 1.50 GB`.
5. **Dev build.** The title bar shows the `DEV BUILD` pill; each refused session's panel reads `Dev build cannot host sessions on gated repos. Use the packaged build.`, `[+]` is disabled for that repo, and no session in a gated repo is shown running: each reads `▲ refused at start`.
6. **keel data directory changed.** The amber `data ! changed` chip opens a popover with the previous and current values of the three variables.
7. **Restart limit reached.** The panel shows the restart count (`3/3`) and the last error. The session stays stopped and read-only.
8. **Registry changed.** A warning card in the gate panel shows the old and new values.
9. **Gate unknown.** A gray dashed `unknown` badge (never green) with the exit code or error from `keel evidence check`.
10. **Empty states.**
    - No projects: the text `No projects`. The header `+` and the centre's `Add project…` add one; the tree has no button of its own.
    - No worktrees: `+ New worktree`.
    - No sessions: `Open Agent Terminal or Chat`, with two buttons under it, `New Agent Terminal ⌘T` and `New Chat ⇧⌘T` (labels, shortcuts and order from the menu table; Agent Terminal came first in the menu and the docs, and the buttons' Chat-first order from the renderer pass of 2026-12-08 had no recorded reason). While a session cannot start, both are disabled and the reason is shown under them. Under the buttons two lines say what each is, in the same order: Agent Terminal is claude's own terminal interface in a tab, whose plan and agents the Delivery tab cannot read; Chat is binnacle's own view of a claude session (permission requests and blocked calls as cards, plan and agents in the Delivery tab). While a plugin directories value or a credential helper waits for confirmation, a line above the buttons says `A new session is refused until you confirm <name>.` with the link `Open the confirmation sheet`; the buttons stay enabled.
    - No worktree selected: `Select a worktree`.
    - Empty queue: `Nothing needs your approval. A review that passed and waits for your signature is listed here.`
    - Empty diff: `No changes against <base>`.
    - No result files: `No result files yet. New or changed documents and images in this worktree show here until they are committed.`

Tooltips: no element has a `title` attribute, so the system tooltip never shows. An element carries `data-tip`, and one `popover="hint"` element shows it as plain text below the trigger (above when there is no room) after a 500 ms hover or on keyboard focus. The tip lets clicks through, so one that lies over the next row never takes that row's click. A tip that is not the element's label or text is also its `aria-description`, except on the `*` mark inside an `aria-hidden` badge: the row's label names the badge without the mark, so the mark's caveat reaches pointer users only (as it did with `title`). The terminal's own scrollbar takes the same thumb color through the xterm theme.

Surfaces drawn by the main process, not the renderer:
- **Confirmation window** (plugin directories, credential helpers). The owner window with the `needs your decision` badge: warning lines first as plain sheet text, then the file, key and SHA-256 rows, then the value in a bordered mono box that shows eight lines and scrolls inside itself, then the note and the buttons `Not now` (focused) and `Use this value`. The file row shows three and a half lines at most, and a path with a character outside printable ASCII other than a Hangul syllable, a backslash or a space at its start or end is shown escaped under the first warning line `The file path contains unusual characters (shown escaped).` A Hangul path reads as itself with no warning line. A file path or value with any character outside printable ASCII gets one more line right under it, in the muted 11 px mono of `chat-box-note`: `outside printable ASCII: 한 U+D55C, 글 U+AE00`, the distinct characters in order of first appearance. Only a composed Hangul syllable is drawn beside its code point; every other character shows as its code point alone. After 16 characters the line ends with `, and N more`, so it takes at most four lines. A plain ASCII path or value has no such line. An early press or a typed character answers `Not now` (DESIGN, "Confirmation guard, spaces and order").
- **Approval dialog.** It shows the repos, the head verdict, the evidence id, the check to run first (`keel evidence show --root <id>`), the command to type in Terminal.app (`keel approve <id>`) and the Touch ID prompt text exactly as keel shows it: `approve merging review chain <id> in <repos>` (keel `lib/approver/keel-approve-signer.swift`). Its single button is `Close`; there is no Copy and no Run. Escape closes it, and Return presses the focused button, which is `Close` when it opens (`defaultId` and `cancelId` 0). It opens in an owner window: a frameless modal window centred on the app window, in the app theme, drawn like a sheet: the sheet padding, the message as a sheet title, each fact as a `◇ key value` row (`kv-row`), each note as sheet text, and `btn-ui` buttons. Both buttons of a confirmation keep the neutral style, and the focused one is `Not now`. A value breaks after a space, a hyphen or a question mark (not after a hyphen that one of `? ) / ! . , : ; $ ] }` follows, nor after a question mark that one of `? ) " ' / ! . , : ; ] }` follows; this is what the height estimate counts, and Chromium has more rules, such as a break before `(` and none after a hyphen before a digit in `=-1`), and inside a longer run only when that run does not fit a line, so an id can break at one of its own hyphens but not between two letters; it keeps the spaces inside it, shows a space at its start or end escaped as `\u{0020}` with a warning, and is never cut (the file row and value box of a confirmation or of a refused value scroll inside themselves, see "Confirmation window"); the rows and notes scroll while the buttons stay in view. A key takes at most half the row. The text cannot be selected. A credential or plugin-dirs confirmation uses the same window with an amber `needs your decision` badge beside the title, and the Close-only window for a value binnacle will not pin has an amber `action needed` badge there (the gate badge shape, `1px` amber border); no owner window has a coloured edge, because an edge alone would be state by color alone.
- **External link confirm.** It shows the full URL before opening. Not built yet: nothing in the window can open a link. Help → Report a Problem… does not pass through it, because its link is not content: main builds it from fixed parts and its own version facts (§1).
- **Notifications.**
  - `feat-login: waiting for your input`
  - `web-app r-11c0a9f2: review PASS. Still needs your approval in Terminal.app.`
  - `web-app r-11c0a9f2: review NEEDS_FIXES`

  A click only focuses the tab or panel.

---

## 8. Accessibility

- **Focus order:** title bar, sidebar, tab bar, session, diff, gate panel. A `2px` sky focus ring is always visible on keyboard focus.
- **Shortcuts** (each is a menu item; the labels are the menu labels in `MENU_ITEMS`):
  - `⌘1–9` Select Tab → Tab 1–9;
  - `⌃⇥` and `⇧⌘]` Show Next Tab; `⌃⇧⇥` and `⇧⌘[` Show Previous Tab; both wrap at the ends of the selected worktree's tabs;
  - `⌘W` Close Tab (asks first while the session works or waits for an answer, see §4);
  - `⌘T` New Agent Terminal; `⇧⌘T` New Chat;
  - `⌘F` Find… (the chat find bar on a chat tab, the terminal find bar on a terminal tab); `⇧⌘P` Command Palette…;
  - `⌘L` Focus Input;
  - `⇧⌘D` Toggle Diff;
  - `⇧⌘G` Toggle Side Panel;
  - `⌥⌘1` Show Gate; `⌥⌘2` Show Delivery; `⌥⌘3` Show Artifacts (each opens the side panel on that tab);
  - `⌥⌘↑/↓` Previous Worktree / Next Worktree;
  - `⌘0` Actual Size; `⌘=` Zoom In; `⌘-` Zoom Out (the main window only; a new main window starts at Actual Size, set once its first page has loaded, so a level left from earlier does not carry over; a reload keeps the level);
  - `⌘,` Settings….
- **VoiceOver labels:**
  - worktree row: `feat-login, waiting for your input, gate: needs approval`; a session title is read last and named as one, after the real activity and gate state: `feat-login, waiting for your input, gate: needs approval, session title: Fix the login flow`;
  - badge: `gate: needs fixes`;
  - unverified value: `score 91, unverified`.
- **No state by color alone.** Every badge has text, and every mark has a distinct shape.
- **Reduce motion:** the working ring, the waiting pulse and the Delivery tab's agent crabs are static.
