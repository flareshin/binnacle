# Repository page settings

Settings for the GitHub repository page, to be applied by hand by the owner. None of this has been applied. Everything here is a proposal; nothing in the app depends on it except the release steps at the end.

## Description

Pick one (each is at most 120 characters):

1. `macOS app that runs Claude Code sessions side by side, each in its own git worktree, with keel's gate in view.`
2. `Parallel Claude Code sessions on macOS, one git worktree each, with review gates and an approval no agent can press.`
3. `A desktop workspace for Claude Code agents: worktrees, terminal and chat sessions, keel gates and diffs in one window.`

## Website

Leave the "About" website field empty. There is no project website.

## Topics

`claude-code`, `claude-agent-sdk`, `ai-agents`, `agent-development-environment`, `git-worktree`, `code-review`, `developer-tools`, `electron`, `typescript`, `macos`, `apple-silicon`

## Features

| Feature | Setting | Why |
|---|---|---|
| Issues | On | The bug and feature forms in `.github/ISSUE_TEMPLATE` need it; blank issues are off. |
| Private vulnerability reporting | On | [SECURITY.md](../SECURITY.md) tells reporters to use it. Check that GitHub offers it for the repository's visibility; DESIGN §7 still lists the repository as private. |
| Discussions | Off | Unless you want a place for questions outside issues. |
| Wiki | Off | The documentation lives in the repository. |
| Releases | Shown | The in-app updater reads them (below). |

Social preview image: none is prepared. `docs/images/hero-workspace.png` is 2880 x 1800, not the 2:1 ratio GitHub uses for previews.

## First release checklist

Before step 1, decide where downloads live, because steps 7 to 9 only work when anyone can fetch the files without signing in. binnacle sends no GitHub login with an update check, so a release in a private repository gives every user a "not found". Either make this repository public, or publish from another public repository and change `RELEASE_FEED` in `src/main/update/releaseKeys.ts` and the addresses in the README first. Making this repository public also publishes its whole history: read it for names, paths and anything else you do not want seen, since a later commit does not remove them.

The updater looks for `update.json` and `update.json.sig` at `https://github.com/flareshin/binnacle/releases/latest/download/` and downloads the zip from `https://github.com/flareshin/binnacle/releases/download/v<version>/`. DESIGN calls that feed provisional until you decide where public downloads live. A build only checks for updates when it was built with a release key, so users of a build without one must download the next version by hand.

1. Set the release version with `npm version <version> --no-git-tag-version`, which changes `package.json` and `package-lock.json`, and give the Unreleased section of `CHANGELOG.md` that version and the date.
2. Make the release key once: `node scripts/release/make-key.ts`. It writes the private key outside the repository (by default under `~/.config/binnacle-release/`, mode 600) and prints the public key. Back the private key up; never commit it.
3. Put the printed public key in `RELEASE_KEYS` in `src/main/update/releaseKeys.ts`, and commit it with the version. Build only from that commit: a build made before it has no key and never checks for updates.
4. Build: `npm run dist`. It writes the dmg and `binnacle-<version>-arm64-mac.zip` to `out/dist/`.
5. Write the release notes to a plain text file outside the repository.
6. Sign the manifest: `node scripts/release/make-manifest.ts out/dist <notes file>`. It writes `update.json` and `update.json.sig` to `out/dist/`.
7. Create a GitHub release tagged `v<version>` and upload four files: the zip, the dmg, `update.json` and `update.json.sig`.
8. Check that GitHub's "latest" release link points at this release, since the updater asks for `latest/download/update.json`. Signed out, `curl -fsSIL https://github.com/flareshin/binnacle/releases/latest/download/update.json` must end in a 200.
9. Install the dmg on a Mac by the README steps and confirm Settings no longer says "This build has no release key".
10. Then update the places that say nothing is released: the opening of `SECURITY.md` and of `CHANGELOG.md`, and the README: its introduction, the download section (it can name the Releases page as available), the status note under "Updating" (updates are active from this version), the Updates row under "Limits and non-goals" and the Status paragraph. Search all three files for "release" to find any line left.
