# Repository page settings

Suggested page settings for [flareshin/binnacle](https://github.com/flareshin/binnacle).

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
| Private vulnerability reporting | On | [SECURITY.md](../SECURITY.md) tells reporters to use it. |
| Discussions | Off | Unless you want a place for questions outside issues. |
| Wiki | Off | The documentation lives in the repository. |
| Releases | Shown | The in-app updater reads them (below). |

Social preview image: none is prepared. `docs/images/hero-workspace.png` is 2880 x 1800, not the 2:1 ratio GitHub uses for previews.

## Manual downloads

Version 0.1.0 is meant to ship as a standalone Apple silicon DMG, built without a release key. Until its release is published, the README offers no download and points to building from source.

To publish it, on an Apple silicon Mac with Node.js 24 or later and `gh` signed in to an account that can write to this repository:

1. Start from a clean, current `main`: `git switch main && git pull --ff-only`. `git status --short` must print nothing.
2. Install and test: `npm ci && npm test && npx tsc --noEmit`.
3. Build: `npm run dist`. It writes `out/dist/binnacle-0.1.0-arm64.dmg`. Open it, drag the app to Applications and start it once.
4. Write the release notes to a plain text file outside the repository.
5. Create the tag and the release from the commit you built:

   ```bash
   gh release create v0.1.0 out/dist/binnacle-0.1.0-arm64.dmg --repo flareshin/binnacle --target "$(git rev-parse HEAD)" --title "binnacle 0.1.0" --notes-file <notes file>
   ```

6. Check the download without signing in. The two SHA-256 values must match:

   ```bash
   curl -fL -o /tmp/binnacle-0.1.0-arm64.dmg https://github.com/flareshin/binnacle/releases/download/v0.1.0/binnacle-0.1.0-arm64.dmg
   shasum -a 256 out/dist/binnacle-0.1.0-arm64.dmg /tmp/binnacle-0.1.0-arm64.dmg
   ```

7. Only then put the download button and the text link back in the README, in one pull request, and undo the source-build wording under "Download" and "First launch". A test keeps the button, the text link and the version in `package.json` in step.

## Future releases with in-app updates

The updater looks for `update.json` and `update.json.sig` at `https://github.com/flareshin/binnacle/releases/latest/download/` and downloads the zip from `https://github.com/flareshin/binnacle/releases/download/v<version>/`. A build only checks for updates when it was built with a release key, so users of a build without one must download the next version by hand.

1. Set the release version with `npm version <version> --no-git-tag-version`, which changes `package.json` and `package-lock.json`, and add a section for that version and its date to `CHANGELOG.md`.
2. Make the release key once: `node scripts/release/make-key.ts`. It writes the private key outside the repository (by default under `~/.config/binnacle-release/`, mode 600) and prints the public key. Back the private key up; never commit it.
3. Put the printed public key in `RELEASE_KEYS` in `src/main/update/releaseKeys.ts`, and commit it with the version. Build only from that commit: a build made before it has no key and never checks for updates.
4. Build: `npm run dist`. It writes the dmg and `binnacle-<version>-arm64-mac.zip` to `out/dist/`.
5. Write the release notes to a plain text file outside the repository.
6. Sign the manifest: `node scripts/release/make-manifest.ts out/dist <notes file>`. It writes `update.json` and `update.json.sig` to `out/dist/`.
7. Create a GitHub release tagged `v<version>` and upload four files: the zip, the dmg, `update.json` and `update.json.sig`.
8. Check that GitHub's "latest" release link points at this release, since the updater asks for `latest/download/update.json`. Signed out, `curl -fsSIL https://github.com/flareshin/binnacle/releases/latest/download/update.json` must end in a 200.
9. Install the dmg on a Mac by the README steps and confirm Settings no longer says "This build has no release key".
10. Then update the README: the download links, the status note under "Updating" (updates are active from this version), the Updates row under "Limits and non-goals" and the Status paragraph.
