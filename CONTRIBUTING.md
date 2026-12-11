# Contributing to binnacle

Thank you for taking the time. This page covers building, testing, the rules the code follows, and how to file an issue.

## Build and run

You need an Apple silicon Mac, Node.js 24 or later, and the `claude` CLI signed in.

```bash
npm install
npm run dev
```

`npm run dev` builds first and then opens the app; the window loads the built renderer from `dist/renderer`, so rerun it after a renderer change. A development build never hosts sessions on a gated repository. To try the packaged app, run `npm run package` (an `.app` directory) or `npm run dist` (dmg and zip in `out/dist/`).

## Test

```bash
npm test
npx tsc --noEmit
```

Both must pass before a pull request. Tests are `node:test` files at `tests/**/*.test.ts`; that layout is the one keel counts and runs. PTY, Electron and the Agent SDK sit behind interfaces that tests fake.

## House rules

- **Tests with every logic change.** A change in behaviour ships with tests in the same pull request.
- **Design and code agree.** [docs/DESIGN.md](docs/DESIGN.md) describes the behaviour. Where it and the code disagree, fix one of them in the same change.
- **Allowlists are pinned on purpose.** The git command table, the IPC allowlist and the other fixed command tables are each pinned by a test. Growing one is a deliberate change: say why in DESIGN.
- **No code comments.** Names and tests carry the meaning. The only comments in `src/` are licence headers of adapted third-party code.
- **English** for code, docs, commit messages and UI text.
- **Nothing personal or machine-specific in code.** No personal paths, company data or secrets; anything machine-specific goes in settings.
- **Screenshots come from the showcase.** If you change what a README screenshot shows, re-render it with `npx electron scripts/showcase/capture.ts --out docs/images`.

## Issues

Use the issue forms: **Bug report** or **Feature request**. Before you file:

- search existing issues;
- for a bug, include the binnacle version (Settings shows it under Updates), the macOS version and your Mac model;
- attach the log only after reading it (Help → Show Logs in Finder). Remove paths, project names or anything else you would not publish.

Do not report a security vulnerability in an issue. See [SECURITY.md](SECURITY.md).

Before proposing a feature, read [Limits and non-goals](README.md#limits-and-non-goals). Some things are left out by design: a shell inside the app, a permanent "Always allow", and any approve or merge action, or a push other than the one for keel-approved worktrees.

## License

This repository is licensed under the [Apache License 2.0](LICENSE). Under its section 5, a contribution you submit is licensed under the same terms unless you state otherwise.
