# Changelog

All notable changes to binnacle are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

No version has been released yet. `package.json` reads 0.1.0, a pre-release version. The section below covers the most recent work; the stages before it (sessions, worktrees, the gate panel, the approval queue, the diff drawer, chat, keel setup and keel updates) are summarised in [docs/BUILD-STATUS.md](docs/BUILD-STATUS.md).

## [Unreleased]

### Added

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

### Changed

- The empty session area says beforehand when a waiting confirmation will refuse a new session, with a link to the confirmation sheet. A refused tab has a `Close this tab` button.
- The plugin directories sheet says what the value does: Claude Code loads each folder in it as a plugin in every session.
- With no projects, the sidebar keeps one way to add a project instead of two.
- The diff drawer no longer shows git's four file header lines, marks added lines with a brighter bar, says how many untracked files its line totals leave out, and stays small while there is nothing to list.
- The Artifacts tab says what it lists above the list, and the file view says what "unverified" means there.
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

### Fixed

- A long path in a confirmation sheet breaks at a slash or a hyphen before it breaks inside a word.
- Sheets start on the button they mark: the data directories sheet started on Quit and the keel sheet on its first button, because the mark was applied before the sheet opened.
- Restoring a saved chat could hang startup on certain command markup; it is now read in one pass.
- A stopped turn stays marked as stopped when any of its interrupts was accepted.
- A request claude withdrew before it arrived is cancelled at once and shows nothing.
- A session started by shortcut closes the new-session menu.
- The test runners work while `NODE_V8_COVERAGE` is set.
