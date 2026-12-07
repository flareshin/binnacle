# binnacle

binnacle is a desktop agent development environment (ADE) for macOS. It runs several Claude Code sessions side by side, each in its own git worktree, and shows next to each one what [keel](https://github.com/flareshin/keel) knows about it: whether it can ship, why not, which review chains passed and which wait for the owner's approval.

Status: design (see [docs/DESIGN.md](docs/DESIGN.md) and [docs/SCREENS.md](docs/SCREENS.md)). No code yet.

## What it does

- Projects, worktrees and one or more agent sessions per worktree, each in a real terminal.
- A gate panel per worktree, read from `keel evidence check` and `keel evidence show`.
- An approval queue of passed review chains. binnacle shows the `keel approve` command and the Touch ID prompt text; the owner types it. binnacle never runs push, merge or approve.
- A diff view against the integration base, and notifications when a session waits for input or a review verdict lands.

## What it does not do

- Edit code (no LSP, debugger or extensions); use your editor.
- Write keel evidence, change hook settings, or start agents with an environment the owner did not fix.

## License

Apache License 2.0, see [LICENSE](LICENSE).
