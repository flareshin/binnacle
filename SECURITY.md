# Security policy

binnacle runs coding agents on your machine and shows what keel says they may ship. Its security rests on a few invariants: the app page is untrusted, binnacle has no approve or merge function and pushes only a keel-approved commit that you confirm, sessions start in a fixed environment, and updates are trusted by a release key. This file says how to report a problem and what binnacle does and does not protect against today.

## Supported versions

| Version | Supported |
|---|---|
| Latest published release | Yes |
| Any older release | No. Update to the latest release first. |

No release has been published yet.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting on this repository: the **Security** tab, then **Report a vulnerability**. Do not open a public issue, discussion or pull request for a vulnerability.

A good report contains:

- what an attacker can do, and from where (an agent in a session, a file in a repository, another process of the same user, the network);
- the binnacle version (Settings shows it under Updates) or the commit you built, and the macOS version and Mac model;
- the shortest steps that reproduce it, with a scratch repository if one is needed;
- what you expected and what happened;
- log lines from `~/Library/Logs/binnacle/main.log` if they help. Read them first and remove anything you would not publish.

Do not include real credentials, tokens or private repository content. A synthetic value of the same shape is enough.

## Scope

In scope:

- the binnacle app: main process, preload, renderer and the IPC allowlist;
- the owner window used for approvals and for confirming plugin directories and credential helpers;
- the settings scan, the environment allowlist, the git command table and the other fixed command tables;
- the in-app updater, its manifest check and its install step, and the release scripts in `scripts/release`;
- the bundled `keel-install.command`, `keel-update.command` and `keel-setup-lib.sh`.

Out of scope here (report to the project concerned):

- keel itself, including its hooks, its evidence store and `keel approve`;
- Claude Code, the Claude Agent SDK, Electron and macOS, unless binnacle uses them in an unsafe way.

A known limit listed below is not a new finding by itself. A way to go beyond what it describes is.

## Trust model

From [docs/DESIGN.md](docs/DESIGN.md) §5 and §10.

- **The renderer is untrusted.** It draws agent content (chat markdown, diffs, agent terminals). It runs with context isolation and sandbox, and reaches main only through a typed preload and an allowlist of IPC calls. Commands run from fixed tables through `execFile`. No approve or merge function exists; the one push runs only for a keel-approved commit, after you confirm it in a window main owns.
- **Main shows the approval.** When you pick a queue entry, main re-reads `keel evidence show`, validates the chain id (`^[A-Za-z0-9._-]{8,64}$`) and opens an owner window the renderer cannot draw into. The window runs no script, shows the `keel approve <id>` text, and has only Close. You type the command in your own Terminal.app; there is no copy button, because an agent can rewrite the clipboard with `pbcopy`. keel asks for no Touch ID or signature when you approve (it dropped approval signing), so nothing proves you were at the Mac: an agent that writes approval evidence through an interpreter produces an approval keel accepts (keel DESIGN 5.6a).
- **HTML and SVG from a worktree are shown as a picture, never as a page in the app.** Main reads the file by the id it issued (the same no-link checks as any artifact, the whole file up to 4 MiB), decodes it exactly as the Source view does, loads that text as UTF-8 in a hidden off-screen window with scripts off, DNS prefetching off, sandboxed, with no preload, on an in-memory session of its own whose request filter cancels everything but one one-time document URL, served with a policy that allows inline styles and `data:` images only. SVG is wrapped as a base64 image, never loaded as a document. Main captures a PNG, destroys the window and clears the session; the renderer gets the PNG. A 5 s watchdog ends a render that does not finish. The app page's policy is unchanged.
- **Gate data is display-only.** keel's readings, approvals included, are unsigned evidence in a store protected by checks of command spelling, which an interpreter can bypass. Badges and the queue built from them never decide anything.
- **Fixed environment.** Sessions and keel calls start with an environment allowlist. Settings `env` names must be on an exact allowlist; any other name refuses the start or stops the running session. Credential helpers in project or local settings refuse; in user settings they are pinned to the value you confirmed, and only its SHA-256 is stored.
- **Owner confirmations.** What you confirmed (the data directories in the app's first-run sheet; a `claude` file you chose in the macOS file dialog; `CLAUDE_CODE_PLUGIN_DIRS` and each credential-helper pin in the owner window) is kept in `state.json` with an HMAC-SHA-256 over the kind, the record and a format version. Its key is a random secret binnacle keeps encrypted with Electron `safeStorage`, whose key the macOS Keychain holds. A record whose MAC does not verify, a missing MAC, and any failure to open the secret count as not confirmed, and binnacle asks again in the same place. Records from before this change have no MAC and are asked once more after the update. The data-directory sheet is drawn by the renderer, not by main: its button sends an argument-free IPC call that main accepts only from the app's own page, and main then records the values it read from your login shell itself. The MAC stops a forged `state.json`; it does not stop a compromised renderer from pressing that button.
- **Git.** Only fixed, mostly read-only entries run, with no merge or force and one push entry (one commit to one branch of origin, never origin's default branch). The push is the one call that lets a repository hook run, its pre-push hook. Every other call carries `core.hooksPath=/dev/null`, `core.sshCommand=/usr/bin/ssh`, `core.pager=cat`, `core.askPass=`, `diff.external=`, `protocol.ext.allow=never` and `uploadpack.packObjectsHook=`. Filter drivers and upload-pack commands set in a repository's local config are blanked or refused before status, diff, fetch, ls-remote and worktree removal, and git never fetches a missing object on its own (`GIT_NO_LAZY_FETCH=1`), so a partial clone cannot make status or diff run the repository's upload-pack command or credential helper.
- **Packaged build.** Electron fuses `RunAsNode`, `EnableNodeOptionsEnvironmentVariable` and `EnableNodeCliInspectArguments` are off; `EnableEmbeddedAsarIntegrityValidation` and `OnlyLoadAppFromAsar` are on; `GrantFileProtocolExtraPrivileges` is off. A packaged app refuses to start with a remote-debugging, inspector, extension or web-security switch. A development build never hosts sessions on gated repositories.
- **Updates.** The app checks an Ed25519 signature over `update.json` with a public key built into it before parsing anything. The manifest pins the bundle id, version, architecture and the zip's name, size and SHA-512. The manifest, its signature and the zip are fetched over HTTPS, and every redirect hop is checked before it is followed: it must be HTTPS, must not revisit an address, and there are at most five. Requests send no cookies or saved logins. The extracted bundle must have the same bundle id and version and pass `codesign --verify --deep --strict`, which proves the bundle is whole, not who made it. Nothing is replaced while the app runs. A build with no release key, or a development build, makes no update request.

## Known limits

Accepted in [docs/DESIGN.md](docs/DESIGN.md) and not fixed today.

### Signature and same-user processes

- binnacle is ad-hoc signed, not Developer ID signed and not notarized. An agent running as your user can replace the app by hand.
- After an update macOS may ask again for permissions it ties to the code identity, because each ad-hoc build has a new one.
- The owner window is themed, so a compromised renderer can imitate it inside the app window more easily than a system alert. An imitation cannot pin a value, but an imitated approval could show a different chain id. Running `keel evidence show --root <id>` in Terminal.app remains the check.
- The confirmation guard swallows keys and early presses for 600 ms after the window is shown or focused. An owner who presses nothing for 600 ms and then, without reading, presses Tab and Enter or clicks the confirm button confirms, as with any dialog.
- At 11 px a composed Hangul syllable can pass for a Latin pair, and such a path gets no warning line. A name that mixes Hangul and Latin letters gets a warning line, and any path or value with a character outside printable ASCII gets a line under it listing its first 16 such characters by code point (`한 U+D55C`), which shows a syllable that the text alone could hide. The owner still has to read that line.
- An agent that can read binnacle's Keychain item, run code inside binnacle, or get you to press "Always Allow" for a process of its own can sign confirmation records. A record that verified once can be put back with its MAC, so a value you confirmed earlier and later replaced passes again without a question. After an in-app update macOS may ask whether binnacle may use its Keychain item; denying it, or not answering within a minute, makes binnacle ask for every confirmation again.
- Electron's Keychain item is named after the app (expected `binnacle Safe Storage`), not after who made it, and whether access to it is tied to binnacle's code signature is unverified. A same-user process that creates that item with a password it knows before binnacle first uses it, or that replaces it, could decrypt binnacle's key and sign confirmation records, possibly with no prompt. Check the item's access list as HANDS-ON-TESTING describes.
- A Keychain prompt names an app, not a path, and an agent can build a bundle called binnacle. Allow a binnacle prompt only right after you started binnacle yourself or pressed its confirm button; deny any other. Denying is always safe: binnacle asks again.

### Drawing agent content

- Markdown from a chat message or a worktree file is drawn only if a guard accepts its shape and the parse is not still running after a quarter of a second, checked between steps; otherwise it is shown as plain text. The parse runs in a worker thread, not on the window's main thread, and a watchdog terminates a worker that has not answered after 0.4 s, so a single slow step of the `marked` 18.4.0 lexer costs the window only the wait for that document, not its responsiveness. What still runs on the window's thread is copying an accepted tree and drawing it. The tree is bounded (24,576 nodes, and drawn text at most twice the source plus 16 KiB, 208 KiB at most), so that work is bounded too: for the costliest accepted trees, copying, checking and rendering to a string took 61 ms to 114 ms in node, and the window's commit and layout come on top of that. The worker has no memory limit of its own: it shares the window's renderer process, so a parse that exhausts memory could still end the window. That would be a crash, not a way to read or change anything. The worker script is served with its own response policy (no fetch, no nested worker); it runs only binnacle's bundled parser and imports nothing else.
- The rendered view of HTML and SVG still feeds the agent's bytes to Chromium's HTML, CSS, image and font code and to the GPU process, in a sandboxed renderer of its own; a bug there is outside what binnacle's measures close. That renderer has no memory quota of its own; it is bounded by the 4 MiB source, the picture caps and the 5 s watchdog. Measured on Electron 45.6.1 and again on 45.7.0 with hostile fixtures: no request and no connection at a local canary, and no lookup of a name the document chose in Chromium's net log, for the vectors listed in DESIGN §4c. Only the `dns-prefetch` link rows have a positive control (the same file with prefetching on looked the names up); the other vectors resolved nothing either way, so for them the zero shows no leak was seen, not that the setting stopped one. A `<link rel=dns-prefetch>` to an absolute URL did make real lookups (found by review on 2026-12-08: the first fixture used a protocol-relative name, which never resolves, so the earlier "no lookup" proved nothing for it); the render window now runs with Blink's DNS prefetching off, which took those lookups to 0. Not measured: the operating system's resolver outside Chromium's net log, and any later Chromium version (a test pins Electron 45.7.0).

### Updates

- A replayed manifest of an older but still higher version is accepted (no signed sequence or expiry yet).
- A rotated-out key keeps its power until a build without it is installed.
- The release feed location is provisional until the owner decides where public downloads live.
- Redirect hops are checked for HTTPS, loops and count, not for host. The host GitHub redirects release assets to, and how many hops it takes, have not been seen from a real release yet. An https-to-http hop has been refused in unit tests, but in the real runtime only an http hop to a host outside the smoke override was tested.

### Git

- Filter drivers from your global git config still run (for example your own LFS).
- `worktree add` still runs a local smudge filter; blanking it would check out encrypted or LFS files undecoded.
- Status and diff look at a submodule only as far as its recorded commit (`--ignore-submodules=dirty`, `--submodule=short`), and fetch does not recurse into it, so a submodule's own filters and commands do not run; a moved submodule commit shows as one changed file, and changes inside a submodule's checkout do not show.
- The repository's config is listed and then used in two steps; a process that rewrites `.git/config` between them is not stopped, and such a process can already act directly.

### Settings and keel

- Open in <editor> (Settings, off by default) launches Visual Studio Code, Cursor or Xcode on the worktree folder with `/usr/bin/open -a <fixed name> <path main holds>`. The page can set that preference and ask for the open, so a compromised renderer can start a chosen editor on a registered worktree without your click; it cannot name another program, path or flag. The editor then acts on what the folder configures (tasks, extensions, build settings), outside binnacle's allowlisted environment and keel's hooks.
- Allow rules and hooks in agent-writable settings (a worktree's `.claude/settings.json` and `.claude/settings.local.json`) bypass the permission cards. binnacle shows a banner on each change and does not stop the session. Changes in user settings are not flagged.
- Credential helper coverage does not include nested MCP `headersHelper`, admin-only `policyHelper` or `processWrapper`.
- Managed settings are not read (a managed `disableAllHooks`, `allowManagedHooksOnly`, `permissions.denyInsteadOfPrompting`).
- While keel is missing, a session in an unlisted repository has no keel hooks and can still `git -C` into a listed repository, or push to one as a submodule.
- The keel update check asks whatever `origin` of `~/git/keel` is and does not test its URL; only the update script refuses a foreign origin.

## Further reading

- [docs/DESIGN.md](docs/DESIGN.md), §5 "keel integration and security" and §10 for every decision above
- [README.md](README.md#security-and-privacy) for what binnacle sends and stores
