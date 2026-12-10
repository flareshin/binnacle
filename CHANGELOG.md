# Changelog

All notable changes to binnacle are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

No version has been released yet. `package.json` reads 0.1.0, a pre-release version. The section below covers the most recent work; the stages before it (sessions, worktrees, the gate panel, the approval queue, the diff drawer, chat, keel setup and keel updates) are summarised in [docs/BUILD-STATUS.md](docs/BUILD-STATUS.md).

## [Unreleased]

### Added

- Settings has **Editor** (None, Visual Studio Code, Cursor, Xcode). With one chosen, the selected worktree gets **Open in <editor>** beside Open in Terminal and Show in Finder. Main runs `/usr/bin/open -a <fixed app name> <worktree path>`; no path, command or flag is taken from the window. An editor that is not installed shows a message saying so.
- Archive a worktree: an `↓` button beside `×` on a worktree row hides the row, and a muted `N archived` line under the project's rows has `Show` and `Hide`. Shown rows say `archived` and offer `Unarchive`. Archiving only hides the row in binnacle's sidebar and narrow rail; git, the folder, the branch and keel's approval queue are untouched. The project folder and a worktree with an open tab cannot be archived. The list is kept in binnacle's state file by folder path. A path leaves it when its worktree or its project is removed in binnacle, when a re-read finds that git no longer lists it, and at launch when every project's listing was read and none lists it; a worktree added with git at a path git lists again at launch starts archived, and the row shows it with `Show` and `Unarchive`.
- A chat's usage line also shows how full claude's context window was after the last turn, for example `· context 42%`, read from claude after each turn. It is left out when claude does not report it.
- A session that finishes a turn or needs a decision while you are in another tab or worktree of binnacle now shows a banner in the window with `Show`, and a chat also plays the system alert sound. Before, nothing but the `◆` mark appeared while the window was focused. An agent terminal gets the banner without the sound, the session on screen never notifies, and the banner goes away once you look at that session. A chat that only came up ready (new or resumed, no turn run) and an agent terminal's first quiet before anything was typed send nothing into a focused window. Settings has **Play a sound when a chat needs you while binnacle is in front**, on by default.
- Chat: a message sent while claude is working is queued and goes when the turn ends, with `Send now` and `Withdraw` on it. `Stop` holds what was queued before it.
- New worktree sheet: an optional first message opens a chat in the new worktree and sends it, and suggests the branch name.
- Sidebar: a worktree whose commits are all in origin's default branch shows `in origin/<branch>`.
- `Past chats` in the tab bar lists the saved Claude sessions of the worktree's folder; one opens as a chat tab with its history, ready to resume.
- Diff drawer → `Add to chat`: the selected diff lines go into the chat box as a note with the file and line numbers; nothing is sent until you press Send.
- Shell tab: Window → New Shell (`⌥⌘T`), the `[+]` menu and the empty session area open the owner's login shell in the worktree folder as a third kind of tab. keel's hooks do not see what is typed there; the kind note, the `[+]` menu item's tooltip and the tab's `$` tooltip say so. A chat in the same worktree can read the shell tabs' recent output with one read-only tool, `read_shell_tabs`, behind a permission card; it has no tool that types into a tab. It counts toward the session cap, stops with its tab and is not reopened at the next launch.
- A session whose turn finished, that raised a permission card or question, or that ended, failed or was refused while its tab was not on screen is marked unseen with `◆` (a sky diamond, beside the state mark) on its tab, its worktree row, a collapsed project row and the narrow rail, and its accessible name says "unseen". Every row keeps the mark's slot, so a row is as tall seen as unseen. Looking at the tab in the focused window clears it; the mark is not kept across a relaunch.
- Window → Next Session Needing You (`⌘J`) goes to the next session with an open card, then the next unseen one, then the next refused one, across projects. With none it says so in a status line.
- The command palette, opened with nothing typed, lists the sessions that need you first, in the same order, each row saying why; an agent terminal, whose waiting is estimated, says `Waiting for input (estimated), unseen`, not that a turn finished.
- In-app updates. binnacle checks a signed release manifest, downloads the new version in the background, verifies it, and offers **Restart to Update** in a banner and in Settings. The app menu has **Check for Updates…**, and Settings has a switch for the automatic check. Active from the first release built with a release key.
- Release scripts: one makes the release key outside the repository, one writes the signed `update.json` and `update.json.sig` for a built zip.
- `npm run dist` builds the download: an ad-hoc signed arm64 dmg and zip.
- A development build (`npm run dev`) shows its own icon in the Dock instead of Electron's: the binnacle mark on an amber tile with a DEV band, so it is not taken for the installed app.
- The app has its own icon: a lowercase b with a compass needle in its bowl.
- The window opens where you left it, and opening binnacle a second time brings the one window forward.
- The Help menu shows the log, the data folder and the third-party notices in Finder.
- Plugin directories and credential helpers are confirmed in a window of binnacle's own instead of a macOS alert. It ignores keys and early presses for 600 ms after it appears, and a typed character answers "Not now".
- The confirmation window carries a `needs your decision` badge; the Close-only window for a value binnacle will not accept says `action needed`.
- Permission cards also appear when your claude settings set `permissions.denyInsteadOfPrompting`, through a permission hook binnacle registers. A chat with that setting shows one notice naming the file.
- The keel sheet lists what `bin/link --check` reported under a drifted link, and says Install keel never forces a write.
- The Delivery tab's plan can fill: chats now offer claude's task list tools.
- The command palette lists Settings.
- An Artifacts tab in the side panel lists the selected worktree's new and changed result files (markdown, text, page source and images), newest first, and shows one in the panel: markdown drawn without HTML, text as plain text, images fitted to the panel.
- HTML and SVG in the Artifacts tab open as a picture of the page, drawn by a hidden window with scripts off, every request refused and DNS prefetching off, with `Rendered | Source` to switch and a larger view. A file over 4 MB, or a page that takes longer than 5 s to draw, is shown as source with the reason.
- The View menu has Show Gate (`⌥⌘1`), Show Delivery (`⌥⌘2`) and Show Artifacts (`⌥⌘3`); the command palette lists them too.
- The confirmation window lists the characters outside printable ASCII in a path or value as code points, under it.
- Projects collapse: the triangle before a project name is a button. A collapsed project shows `●` when one of its worktrees waits for you and the selected look when it holds the selected worktree, and stays collapsed after a relaunch.
- binnacle reads the projects and worktrees again when its window gains focus (at most every 5 s), so a worktree made or removed in a terminal shows up without a restart. A worktree git no longer lists stays, marked as such, while one of its sessions still runs; a re-read never stops a session.
- A worktree whose folder was deleted outside binnacle can be removed: the sheet says the folder is not there, that git's record goes and the branch stays.
- Quitting while a session runs, by closing the window, `⌘Q`, the app menu or the Dock, first asks in a dialog that says how many sessions will stop, with Quit and Cancel. Cancel keeps the app and its window as they were. Nothing is asked with no running session or after Restart to Update.
- `⌘F` on an Agent Terminal tab opens a find bar over the terminal: matches in the screen and scrollback are highlighted, Enter and Shift+Enter step through them, Escape closes and returns to the terminal. The menu item is now `Find…`.
- The Artifacts tab has a filter box. Typing part of a path lists the matching files, so a file older than the newest 200 can be found and opened; with nothing matching it says so.
- Settings has Terminal screen reader support (off by default), so VoiceOver can read the terminal; it applies to open terminals at once.
- A worktree whose folder is gone is marked `folder not there` in the sidebar, and its session area says so once, shows the path and offers `Remove worktree…` instead of New Agent Terminal and New Chat. The mark is read again when the window gains focus.
- The Artifacts filter says how many files match, or `<n> or more` when the list was cut.
- A collapsed project that holds the selected worktree names it under the project name and in its accessible name.
- The diff drawer shows each line's old and new line number; copying lines leaves the numbers out.
- The diff drawer's header has `Prev file` and `Next file` (also `[` and `]` while the drawer has focus), `Wrap` for long lines, and `Tallest`, which switches between the height you dragged and the tallest one that keeps the tab bar and a strip of the session in view.
- An untracked file in the diff drawer shows its lines, read with the same guards as the Artifacts tab; a file they refuse says why.
- `Show in Finder` under an open file in the diff drawer shows that file in Finder. binnacle does not open it, because an agent-written `.command` or `.app` file would run.
- The diff drawer has `All files`, which shows every changed file's diff one under another so a whole change reads by scrolling. Each file keeps its header in view while it scrolls, and is read only as it comes near the view; `[` and `]` jump between file headers.
- The diff drawer groups files under Staged, Unstaged, Untracked and Committed, with counts; a file with both staged and unstaged changes is listed once, under Unstaged, marked `partly staged`, and the Unstaged heading says how many such files it holds (`UNSTAGED 152 · 1 partly staged`). The counts can differ from the Gate panel's, which counts a staged rename as one change: the drawer reads the diff without rename detection, so a rename is a deleted file plus a new file there.
- With more than 12 changed files, the diff drawer has a filter box that narrows the files by path, says how many match, and is cleared by Escape.
- In the diff drawer's All files view, each file's header folds and unfolds it, and `Fold all` / `Unfold all` in the drawer header does every shown file at once. A file whose diff would draw more than 400 lines starts folded, with `folded · 1996-line preview` (or `folded` for a file under the 2000-line cut) in its header, so one large file no longer buries the rest; a folded file is not read. Folds are kept per worktree while binnacle runs.

### Changed

- Looking at a session in binnacle ends the one-minute wait between its notices. Before, a turn that finished within a minute of a notice sent nothing even if you had looked at the session in between. A session nobody looks at still gets at most one notice a minute.
- The approval badge reads `approval recorded` (was `signed approved`), and its absence `no approval recorded`; the gate panel row is `approval`. keel no longer signs approvals, so the old words claimed more than keel records. The README screenshots are shot again.
- A resumed agent terminal counts as not typed into until you type into the new run, so its first quiet after a resume raises no notice in the focused window.
- The approval window no longer shows a `Touch ID text` row, and the `signed` tooltip, README, SECURITY and design notes no longer say an approval is confirmed with Touch ID. keel dropped approval signing, so no such prompt appears. The empty approval queue now reads `waits for your approval`, and the `signed approved` and `signed` tooltips say keel reports an approval it records without a signature.
- In a window narrower than 900 px, each worktree in the sidebar rail shows a short form of its name above its gate code (`w10`, `main`, `up…70` for `claude/upbeat-saha-e9f770`); before, a row showed only the code, so rows with the same gate state could not be told apart without the tooltip.
- With no tab open, the empty session area puts the session-cap line directly under the buttons, before the descriptions of the session kinds, and its top padding is 16 px instead of 24 px, at every drawer height. With the diff drawer at Tallest it leaves out those descriptions whole when they do not fit, instead of drawing their first line cut by the drawer edge; its heading, warning, buttons and session-cap line stay in view.
- An open file in the diff drawer is read again on a refresh only when its counts or its file on disk changed, or the merge base moved; before, a file shown up to the 2000-line cut was read again every 15 s.
- A chat's macOS notification says `<worktree>: needs your decision` when it stopped at a permission card or a question, and `<worktree>: finished a turn` otherwise; an agent terminal keeps `waiting for your input`. `needs your decision` is sent even within a minute of that session's `finished a turn` notification; otherwise when a notification is sent is unchanged, and so is the Dock badge count.
- New Agent Terminal comes before New Chat everywhere: the `+` menu, the empty session area's buttons and their notes, as in the Window menu. With no tab open the tab bar has no `+`; the empty session area is the one place to start, and gets focus when the last tab closes. With tabs open the `+` menu says first when a waiting confirmation will refuse a new session.
- A folder that is not there reads `The folder is not there`, with the path in the tooltip, instead of a sentence with the whole path: a project whose folder is gone takes one line in the sidebar. The Gate, Delivery and Artifacts tabs of a worktree whose folder is gone say only that, without keel's or git's error line, and `Open in Terminal` and `Show in Finder` are disabled.
- The sidebar rail below 900 px groups worktrees under a short project marker with a rule between projects, and collapses and expands projects like the sidebar.
- The project badge sits on its own line under the project name, so a long name keeps about twice the room next to `+` and `×`.
- In Chat a file edit (`Edit`, `MultiEdit`, `Write`, `NotebookEdit`) shows as its path and removed and added lines, on the tool call card and on the permission card, instead of the input text. A `Write` reads as every line added. The first 200 lines are drawn, with `Show all` for the rest, and `Show raw input` keeps the input text on the same card. An input of any other shape shows the input text as before.
- A permission card that offers Allow for this session says under its buttons that it lets only this exact call, the same tool with the same input, run again without asking.
- Find in Chat also searches tool input and output. The current match opens the tool calls whose input or output holds it and marks them; a match past the first 200 lines of output says to open the full output.
- The empty session area says beforehand when a waiting confirmation will refuse a new session, with a link to the confirmation sheet. A refused tab has a `Close this tab` button.
- The plugin directories sheet says what the value does: Claude Code loads each folder in it as a plugin in every session.
- With no projects, the sidebar keeps one way to add a project instead of two.
- The diff drawer no longer shows git's four file header lines, marks added lines with a brighter bar, says how many untracked files its line totals leave out, and stays small while there is nothing to list.
- The Artifacts tab says what it lists above the list, and the file view says what "unverified" means there.
- A cut file diff in the diff drawer says how many added and deleted lines are not shown, so a rewritten file whose first 2000 lines are all deletions says its additions are below the cut.
- The diff drawer lists `f1, f2, f10` instead of `f1, f10, f2`; tracked files still come before untracked ones.
- The diff drawer can be dragged up to the tab bar and a 120 px strip of the session instead of 45% of the column, and keeps the dragged height across launches.
- Added and deleted lines in the diff drawer and in Chat's file edits are coloured as in other diff views: added lines on a green band with a solid bar, deleted lines on a red band with a solid crimson bar, and the changed part of a line rewritten in place on a stronger band. The colour says what git lists as added or deleted; the rule against green as a verdict on work is unchanged.
- Removing a worktree with uncommitted changes names up to five of the changed files instead of only their count.
- A failed Add project names the folder. A folder that is already a project selects that project.
- The empty session area says what Chat and Agent Terminal each are.
- The data directories sheet says what each directory holds, and an unset `CLAUDE_CONFIG_DIR` reads `not set: Claude Code uses ~/.claude` instead of `keel default`.
- The command palette lists `New Worktree in <project>…`, so a narrow window can still make a worktree. The narrow sidebar names the project folder row in its label.
- An approval queue row names the branches that wait on its chain.
- The Setup needed screen says binnacle looks for `claude` only when it starts, and has a Quit button.
- Your confirmations (data directories, plugin directories, pinned credential helpers) are asked again once after this version, because their records now carry a keyed check. A release build keeps the key through the macOS Keychain, so macOS may show a Keychain prompt the first time and again after an update; `docs/HANDS-ON-TESTING.md` says when to allow it.
- A moved submodule commit shows as one changed file, so a worktree with one cannot be removed until it is committed or reset. Changes inside a submodule's checkout still do not show.
- A branch made in the new worktree sheet from a remote base no longer tracks that base, so the gate panel does not show a branch you never pushed as `origin/main · up to date`.
- The data directory popovers say in a sentence where the values come from, instead of the word `untrusted`.
- When every row of a project is ungated for the same reason, the project row carries the badge once and the rows drop theirs.
- The row of the folder you added as the project is marked `project folder`.
- An ungated repo's gate panel says that keel's hooks, where they are on, still run in its sessions and that what they stop is listed under Recent denies; the footer reads `changes to keel's registry are not shown yet` and explains itself on hover.
- A refusal over a value you had not confirmed offers **Start again** once no value of that kind waits: it closes the refused tab and opens a new session in its place. Nothing restarts without that click.
- Markdown is read in a worker and drawn when the result arrives; a document that takes too long, or would draw far more than it holds, is shown as plain text. Refresh tries it again.
- The confirmation window can grow to 770 px and never taller than the screen.
- A failed New Worktree says when git left the branch behind.
- The type check runs on TypeScript 7.
- The keel sheet no longer opens on first run when every check passed. It still opens when keel is missing, and on first run when a check failed.
- A new worktree is selected once it is created, and its sheet says which characters a branch name takes while you type, in place of "Invalid branch name" after Create.
- A project with only its own folder reads "No other worktrees yet".
- The gate panel says what ungated means, its rows and the sidebar's gate badges explain themselves on hover, and the data directories sheet says what to check.
- A session refused over an unconfirmed value has a button that opens the confirmation sheet again.
- A refused start no longer opens the confirmation sheet over the refusal by itself once you chose Not now; the refusal's button opens it. A value you have not seen yet still opens its sheet.
- The new worktree sheet starts on the repo's default branch (what `origin/HEAD` names, else `origin/main` or `origin/master`, else the branch the project folder has checked out), not on the first name in the list.
- A worktree whose only failed session was refused at start says so in the sidebar, in place of "a session failed".
- The memory chip says on hover what it measures, the empty approval list says what will appear in it, and the gate panel's Git title reads "names unverified".
- In the project row, Remove project sits further from New worktree.
- An update is installed by a separate helper after binnacle has exited, not by the running app. The staged bundle is checked again at quit, a failed install is shown at the next start, and a stalled download is stopped.
- A plain file extension no longer counts as mixing Hangul and Latin letters.
- A turn you stopped ends with "Stopped." instead of claude's diagnostic.
- One permission card per tool call: when claude asks through both the hook and the permission callback, both wait on the same card and one answer settles both.
- When every keel check passes, the keel sheet leaves out the install text, commands and buttons.
- Hangul syllables in a file path or value on the confirmation window are shown as they are, not escaped.
- Spaces in the confirmation window are shown as spaces again, not as marks.
- A subagent's model in the Delivery tab is read from where a live session reports it.
- The main window is painted in the theme's background, so a resize no longer uncovers white in the dark theme.
- With no project yet, the centre of the window explains how to add one.
- `npm run dev` builds first, since the window loads the built renderer.
- The command palette matches the whole text of an entry, and a worktree's folder path, rather than the label cut at 120 characters, and lists every match instead of the first 12; the list scrolls with the arrow keys.
- The waiting notification keeps a folder name in any script (a Korean name no longer becomes `worktree`), still without control, direction, zero-width or private-use characters, at most 40 characters.

### Security

- binnacle's own git calls no longer run commands a repository's config names: no repository hooks, pagers, external diffs, SSH commands or upload-pack hooks, and local filter drivers are blanked or refused. A downloaded folder added as a project could otherwise run them on the first status poll.
- A packaged app refuses to start with a remote-debugging, inspector, extension or web-security switch.
- The confirmation window warns when a value runs past its box, and when a name mixes Hangul and Latin letters.
- The log no longer keeps what an agent ran: a tool is logged by name with the kind and length of its target, and claude's stderr by its length and a first line with credential shapes hidden.
- A permission answer is shared only with a request for the same tool and the same input.
- A partial clone could make the automatic status and gate checks fetch a missing object and so run the repository's own upload-pack command, with no click. git started by binnacle, and git started by keel for binnacle, now never fetches on its own; only New Worktree may, and not through a repository's upload-pack command.
- Update downloads check every redirect before following it (https only, at most five, no loop) and send no cookies or saved logins.
- The install helper recognises the old and the new app by inode, so a folder planted where one of them is moved to is not opened in its place.
- A confirmation record written by another process is not taken as your confirmation.
- A file edit on a tool card or a permission card can no longer read as other code or another file than it writes: a bidi control, a zero-width or other invisible character, or a control character other than the tab is drawn as its code point (`U+202E`) in a box, in the path and in every line, and the card says once that the edit holds such characters. Emoji joined by U+200D and emoji with U+FE0F are drawn as they are.

### Fixed

- `Cancel` or Escape on a Remove or Archive sheet opened from a worktree row that is not selected gives keyboard focus back to the row's button; before, the button was hidden again and focus was lost.
- `Reset to defaults` in Settings moves keyboard focus to `Close`; before, the button disabled itself and focus was lost.
- With a diff file open that the filter hides, `[` and `]` step from the row that holds keyboard focus instead of from the first or last file.
- A diff row that holds keyboard focus without being open keeps it when a refresh lists its file as a different entry (an untracked file that was staged, a file that left the list): focus goes to the row now shown for the same path, else to the first row shown; before, focus was lost.
- A sheet or Settings closed by one of its own buttons (`Cancel`, `Close`, `Create`, `Remove`) gives keyboard focus back to the control that opened it when that control is still there, as Escape already did; before, focus was lost.
- With no diff file open, `[` and `]` step from the row that holds keyboard focus instead of starting again at the first or last file.
- When an open diff row closes on refresh because its entry is listed no more, keyboard focus that was in the row goes to the row now listed for the same path, or to the first row; before, focus was lost and `[` and `]` did nothing until the drawer was clicked.
- The `Already added` line under Add project goes away when a project is removed; before, it stayed and could name the project just removed.
- The command palette opened over Settings or a sheet no longer lists Add Project, `New Worktree in <project>…`, `Go to worktree`, `Go to tab`, the sessions that need you or Next Session Needing You, and `⌘J` does nothing there. Before, `New Worktree in <project>…` drew a second sheet, also over the first-launch data-folders sheet, where a worktree could be created before the folders were confirmed, and the others changed the selection behind the open sheet.
- A file removed from the index but kept on disk (`git rm --cached`) is listed in the diff drawer as a staged deletion and as untracked, and the two rows are now two files: each opens alone and shows its own diff, in the list and in `All files`, and `Next file` steps from one to the other. Before, both rows opened together and the staged row showed the untracked file's lines. The drawer now names the entry it asks main for by its path and whether it is untracked, and main refuses any other value. An open row whose entry is listed no more closes on the next refresh; this now includes an open untracked file that was staged, which is listed again under Staged.
- A file whose deletion is staged or unstaged, or the old name of a rename, staged or made in the working tree, is marked `deleted` in its diff row and section header (`partly staged · deleted` when a staged change is under the deletion), and a screen reader reads the mark with the path. A deletion already committed on the branch is still not marked.
- A folded file's header in `All files` says only `folded` unless the file is past the 2000-line cut (`folded · 1996-line preview`); before, it claimed an estimated count, such as `folded · 8 lines` for a change that draws 3. The docs now say that an untracked file starts open whatever its size, as it always has, since its lines are not counted before it is read.
- The New worktree sheet with no base branch left no longer speaks of a remote in a repository that has none: `No branch to start from. Create or rename a branch in the place named beside Base branch, so its name is one binnacle starts from; then open this sheet again.`
- Choosing `keel Setup and Updates…` while the New worktree, Remove project or another app sheet is open no longer draws a second sheet over it; the command palette leaves the entry out there, and the menu's request waits until that sheet closes, as `Settings…` does. Choosing `New Worktree in <project>` from the palette over the sheet of another project opens an empty sheet instead of keeping the branch name and first message typed for the first.

- Select Tab 1 to 9, Show Next Tab and Show Previous Tab move keyboard focus to the tab they select when focus was on a tab button or lost with the terminal or chat box of the tab they hide. Before, focus stayed on the tab button that was no longer selected, so the next arrow key selected that tab's neighbour instead, or was left on nothing after a terminal, so typing went nowhere until `⌘L` or a click. Close Tab does the same when focus is on a tab that is not the one closed. Focus in the sidebar, a text field, the side panel or a sheet stays where it is.
- The Settings sheet's `Reset to defaults` and `Close` stay in view at the bottom of a window shorter than the sheet while its body scrolls; before, `Close` was reached only by scrolling.
- The Remove project sheet says `Archive marks of its worktrees are forgotten.` when the project has an archived worktree.
- The command palette leaves out `Settings…` while any sheet is open beneath it and `keel Setup and Updates…` while keel Setup or a first-launch confirmation sheet is. Chosen there, either did nothing, or opened only after that sheet closed.
- The diff drawer no longer says "Diff could not be read: git diff failed: git parameter refused: base" when the branch it diffs against has a name binnacle does not pass to git, such as `release,1` (a repository with no remote whose only branch is that one, or an origin/HEAD naming it). It says which branch and why, in the words of the New worktree sheet's not-listed line, and lists nothing; it does not diff against another branch instead.
- A file left unmerged by a merge is marked `conflicted` in its diff row, under Unstaged, and a screen reader reads the mark with the path; before, it read as an ordinary changed file while the Gate panel counted it as conflicted.
- `Show in Finder` in the diff names its file for a screen reader (`Show in Finder: src/a.ts`), so the buttons in All files are told apart, and a file the list read as not on disk has no `Show in Finder`.
- A cut file diff says "Showing the first 1996 of 2502 diff lines": the counts include the hunk header rows and, for a new or deleted file, its mode line, so they did not match the row's `+2500`.
- The New worktree sheet with no branch to start from says what to do next: create or rename a branch (on the remote when the list is of fetched remote branches) to a name binnacle starts from, then open the sheet again.
- Add project on a folder inside a repository's `.git` folder, such as `.git/refs`, adds that repository, as picking `.git` itself does; before, it said "Not a git repository". A folder inside a bare repository still gets the bare-repository text.

- Closing a tab selects the tab that took its place, or the one now last when it was the last, and keyboard focus goes to that tab; before, the first tab was selected. This holds for `×`, `⌘W` and a tab main removes.
- With many tabs, the selected tab is scrolled fully into view with its `×`, clear of the edge fade, and the `8/8 running` note beside `[+]` stays on one line.
- A worktree row that holds a tab no longer offers Archive, which main refused with "Close this worktree's tabs before archiving it"; `×` stays. A refused archive alert goes once a tab of that worktree opens or closes.
- The command palette no longer lists New Agent Terminal, New Chat, New Shell, Previous Worktree and Next Worktree while Settings or a sheet is open beneath it, where choosing them did nothing. Previous Worktree and Next Worktree do nothing while a sheet, Settings or a dialog is open; before, they moved the selection behind it.
- A worktree row's accessible name, in the sidebar and the narrow rail, names the project when another project has a worktree on the same branch, as its buttons do: `same in alpha, no session activity, …`.
- The archived line says `2 archived, 1 shown` while `Show` is off and a hidden archived worktree is drawn because it is selected; before, it read `2 archived` with that row on screen.
- Removing a project also drops archived paths that no remaining project lists, when every remaining project's listing was read without a problem, the same rule as at launch; before, such a path stayed until the next launch.
- The quit prompt names only the kinds of tab that run: with only Shell tabs it says "A Shell tab does not come back.", and with no Shell tab only that a Chat or Agent Terminal tab comes back ended and read-only.
- The New worktree sheet offers only base branches that Create can start from. A name git takes but binnacle does not, such as `feat/a+b@c#1`, `release,1`, `feat/🚀rocket` or one longer than 187 characters (`origin/…`) or 189 (a local branch), is left out, and a line under the list says how many: `3 branches are not listed: binnacle starts a worktree only from a name made of letters, digits, ".", "_", "-" and "/", with no part between slashes starting with "." or "-", 187 characters at most.` Before, such a branch was listed and Create failed with "git worktree add failed: git parameter refused: base" or "Invalid request". With no branch left the list reads `No branch to start from.` and `Create` stays off.
- The session-limit line ("8 sessions are running, the most binnacle starts. Close a tab to start another.") goes away once a tab closes and a new one can start. Resume chat and Start again at the limit show the same line. Other errors in that line stay until dismissed.
- An invisible or direction-changing character in a branch name or a diff path is drawn as its code point, so `feat/` followed by U+202E and `exe.gnp` reads `feat/[U+202E]exe.gnp`, not `feat/png.exe`. This covers the sidebar row, its accessible name and tooltip, the narrow rail (where it is a `?`), the command palette, the Gate, Delivery, Artifacts and Past chats titles, and the diff drawer's file rows and the names a screen reader reads; the Base branch list draws an invisible letter such as U+3164 the same way. The branch sent to git and the path used to read a diff stay exact. The diff filter finds a path by the text drawn or the exact text; the palette's search still reads such a character as a space.
- Picking a repository's own `.git` folder in Add project adds that repository; before, it said "Not a git repository: …/.git". A folder git cannot tie to one checkout, such as a separate git directory, still says "Not a git repository".
- At launch, an archived worktree path that no project lists is dropped once every project's list was read without a problem; before, a worktree removed outside binnacle left its path in the state file for good. A worktree that git lists again at that path still starts archived.
- Starting a tab (Shell, Chat, Agent Terminal, a past chat or a start again) in an archived worktree unarchives it, and so does a saved tab restored at launch, so an archived row never hides a tab's `◆` mark or state; closing the tab does not archive it again.
- New Agent Terminal, New Chat and New Shell do nothing while a sheet, the command palette or a dialog is open; before, the tab was created behind it. Choosing one of them in the command palette still works when nothing else is open beneath the palette.
- After Archive or Unarchive with the keyboard, focus moves to the project's `Show` / `Hide` button or to the worktree's row instead of falling to the window; the `N archived` count is marked as a polite live region.
- When two projects have a worktree on the same branch, the Archive, Unarchive and Remove buttons name the project, for example `Archive worktree same in alpha`.
- The narrow rail shows a muted count of the archived worktrees it hides under each project, named `3 archived worktrees, shown in the wide sidebar`, and the command palette says `archived` on `Go to worktree` for an archived worktree.
- The Gate panel's GIT rows for the worktree you are looking at refresh with each 30-second read while binnacle is in front, so changes made in a Shell tab or by a command show up without selecting the worktree again, and `changes clean` no longer sits beside a diff that has files.
- A new worktree can start from a base branch whose name has letters of any language, such as `기능/테스트`; before, git was refused with "git parameter refused: base". Names for new branches are still limited to ASCII letters, digits and `. _ - /`.
- Adding a bare repository says "This is a bare repository. binnacle needs a folder with checked-out files: add one of its worktree folders, or make one with git worktree add." instead of "Not a git repository". The sentence no longer assumes the repository has a worktree folder yet.
- New Shell, New Chat and New Agent Terminal from the menu or the keyboard at the session limit now say "8 sessions are running, the most binnacle starts. Close a tab to start another." instead of doing nothing.
- Adding a folder that is a linked worktree (or a folder inside one) adds the repository under its main checkout, or says Already added. It used to make a second project whose rows offered the main checkout for removal.
- A project added from a submodule checkout, or from a repository made with a separate git directory, has its row at the checkout folder. The row used to point at the git directory, so a session or Shell tab started there and the row offered that directory for removal. A linked worktree of a submodule is added under the submodule's checkout.
- The quit prompt says a Shell tab does not come back; it used to promise every tab would.
- A failed Open in <editor> names the editor, and a refused new worktree names the branch that exists.
- The bar beside deleted lines in the diff drawer and in Chat's file edits is solid, like the bar beside added lines; before, it was dotted, and each line started its own dots, so the bar looked broken at every line edge.
- The CRLF note on a file edit no longer says `Lines end with CRLF.` when only one side has CRLF endings, and a text ending in a carriage return with no line feed is no longer called CRLF: the note names the side (`Added text ends with a carriage return (CR) and no line feed.`), so an edit and its reverse never draw the same card. On a side that mixes CRLF and LF, each CRLF line ends with a `U+000D` box.
- A branch or worktree folder name holding binnacle's status marks (`●`, `◆` and the others) shows each mark as its code point, `[U+25CF]`, in the sidebar, the rail, the palette and notifications, so it cannot pass for a real mark. `■` is now removed from session titles like the other marks.
- In `All files`, the files on screen no longer move while you scroll up and the files above are read: a file not read yet holds the height it will draw where that is known (the lines' frame, the 2000-line cut and its note, an untracked file's first line, a binary file's note), and when a file above the view still changes height the view scrolls by the same amount. `Show full file diff` leaves you at the button, where the new lines begin. A file read while it is on screen and drawn taller or shorter than held still moves the files below it.
- A diff drawer file opened while the 15 s refresh was reading the list was refused with `This file is not in the last diff list`; it is now diffed from the list before.
- A worktree whose folder is gone no longer starts sessions: main refuses a start or a resume there with `The folder is not there` before anything spawns, also in the seconds before the next re-read, and an ended tab there offers no Resume.
- Closing the last tab of a worktree whose folder is gone puts focus on the statement, not on `Remove worktree…`.
- The row of a worktree whose folder is gone no longer grows by a badge line when the gate badges settle at launch: it draws no gate badge, in the sidebar, in the sidebar rail and in the collapsed gate rail, and its accessible name names no gate state.
- A file edit to a file with CRLF line endings no longer marks `U+000D` on every line or says that it holds invisible characters: the card says once that lines end with CRLF, or which side ends with CRLF or mixes endings, so a change of line endings stays visible. A carriage return inside a line is still marked.
- The diff drawer of a worktree whose folder is gone says `The folder is not there` as a plain line instead of an error, and stops reading the diff every 15 seconds.
- With the diff drawer at its tallest, the session strip is 148 px instead of 120 px, enough for the empty session area's heading, a two-line warning and the two start buttons, which were cut in half.

- The sidebar rows no longer shrink one by one at launch. A row drew a `checking…` line until its gate was read, then lost it; now the project row shows `checking…`, an unread row draws no line, and a project whose rows carry their own badges changes height once after every row is read.
- A fully shown file diff is read again when the agent edits the file without changing its line counts, instead of keeping the old text.
- A folder that is not there says so with its path in the sidebar, the gate panel, the diff drawer and the New worktree sheet, instead of `ENOENT` or `Not a git repository`; a project with a problem offers no New worktree.
- One worktree with a different gate badge no longer brings a badge back under every row: the project row keeps the `ungated` badge its ungated rows share, and only rows with another badge show their own.
- A long project name no longer pushes the project badge and buttons out of the sidebar; the name ends with an ellipsis.
- A half-typed answer on a question card is no longer lost when the card scrolls far out of the chat and back; it is dropped once the question is answered or cancelled. An opened tool call also stays open.
- A long path in a confirmation sheet breaks at a slash or a hyphen before it breaks inside a word.
- Sheets start on the button they mark: the data directories sheet started on Quit and the keel sheet on its first button, because the mark was applied before the sheet opened.
- Restoring a saved chat could hang startup on certain command markup; it is now read in one pass.
- A stopped turn stays marked as stopped when any of its interrupts was accepted.
- A request claude withdrew before it arrived is cancelled at once and shows nothing.
- A session started by shortcut closes the new-session menu.
- The test runners work while `NODE_V8_COVERAGE` is set.
