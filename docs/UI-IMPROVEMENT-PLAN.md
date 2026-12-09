# Execution Plan: binnacle UI Visual Polish & GitHub Showcase

## 1. Objective & Scope

### Objective
1. **App UI Visual Polish (`src/renderer/`)**: Elevate the visual craft, hierarchy, spacing, typography, and dark/light theme balance of the Electron + React desktop app while strictly preserving every product and safety rule in `docs/UI-DESIGN.md` and `docs/SCREENS.md`.
2. **GitHub Repository Showcase (`README.md` + `docs/images/`)**: Replace the outdated `"Status: design ... No code yet."` `README.md` with a clear, high-signal repository landing page backed by real, high-resolution screenshots of the polished app.

### Out of Scope
- Do **not** modify `src/main/`, `src/preload/`, `keel` gate logic, or IPC allowlists/handlers.
- Do **not** add any new GitHub API integration screens (e.g., PR/issue viewers) inside the app.
- Do **not** relax any accessibility, contrast, or trust-tier visual rules defined in `docs/UI-DESIGN.md`.

---

## 2. Non-Negotiable Design & Safety Constraints (`docs/UI-DESIGN.md`)

Any visual change **must** pass these invariants:

1. **No claim about work is green (Rule #3)**
   - Never use green or `✓` on gate data, the registry or data directory chips, and never a green verdict on a diff. Diff lines are coloured as in other diff views: an added line has a solid green bar, a green band and a `+` prefix, a deleted line a dotted crimson bar, a red band and a `-` prefix, in the diff drawer and in Chat's file edits; the band says only what git lists as added or deleted (`docs/UI-DESIGN.md`, Diff drawer).
   - Green marks only a state of this machine that binnacle measured itself: the mark and the word `pass` of a passing keel setup check. `tests/no-success-green.test.ts` holds the list of selectors.
   - `✓` / `✗` appear **only** on tool-call results inside chat, rendered in neutral text color.
2. **Trust-tier visual grammar (Rule #4)**
   - **Tier 1 (`signed approved`)**: Neutral `1px` `--text-secondary` outline, key glyph, and text `signed approved`. Absence is plain text `signed not approved` (no glyph, no outline).
   - **Tier 2 (`keel`'s judgment)**: Plain text or `1px` pill (`PASS`, `NEEDS_FIXES`, `needs approval`, `push-ready*`, `not ready`, `auto-merge PASS*`, `ungated`, `unknown`, reasons, recent denies, blocked card). Color only for problems or owner action (`--rose`, `--amber`, `--gray`); everything else uses `--text-secondary`.
   - **Tier 3 (Unverified)**: Review scores, finding counts, test counts in `--text-muted` italic, no fill, trailing `unverified` tag in `11px` monospace. Never color a badge.
3. **Two-Mark Worktree System (Sidebar)**
   - Keep **session activity** (`8px` mark to the right of the worktree name: `●` sky waiting, `▲` crimson failure, `◌` gray rotating working) strictly separate from the **gate badge** (pill under the name).
   - "Waiting for input" and "needs approval" must never share a word, color, or shape.
4. **Grayscale Distinguishability (Chat Cards)**
   - **Permission card**: `1px` `--sky` border, lock-open icon, `PERMISSION REQUEST` header, three equal-weight buttons (`Allow once`, `Allow for this session`, `Deny` — no primary/colored button, no "Always allow"), and, when `Allow for this session` is offered, one secondary line under them saying it covers only this exact call again.
   - **Blocked card**: Heavy `2px` `--crimson` border on all sides, shield glyph, diagonal-striped header `BLOCKED BY KEEL · read-only`, hook/rule id + monospace command, **no buttons**.
   - **Question card**: `1px` `--indigo` border, `Question from Claude` header, answer chips + free-text reply.
5. **Layout & Typography Invariants**
   - Minimum text size: `11px`.
   - Never use `opacity` to mute text; use `--text-muted` at full opacity.
   - All text tokens must maintain `>= 4.5:1` contrast against their base background (`#0D1119` dark / `#FFFFFF` light).
   - Chat message list and composer fill the center column with **no `max-width`** (Rule #7).
   - Title bar height `36px`, session tab bar `38px`, collapsed diff drawer `32px`, sidebar `248px` (`210–320px`), gate panel `288px` (`248–360px`), narrow rails at `<1100px` (`32px` gate rail) and `<900px` (`56px` sidebar rail).

---

## 3. Phase-by-Phase Execution Plan

### Phase 1: Baseline Verification & Initial Captures

1. Run the existing verification suite to establish a clean baseline:
   ```bash
   npm run typecheck
   npm test
   ```
2. Launch the app (`npm run dev`, or build and run via `npm run package` / `scripts/smoke-s5.ts` pattern) and capture baseline screenshots in **both Dark and Light modes** covering:
   - Full 3-column workspace (populated projects/worktrees, active chat, gate panel, approval queue)
   - Chat cards (Permission, Blocked, Question, Tool call expanded/collapsed)
   - Terminal session + expanded Diff Drawer
   - Narrow window rail states (`<1100px` and `<900px`) and modal sheets

---

### Phase 2: App UI Visual Polish (`src/renderer/`)

> **Implementation note**: Read each target component before editing. Prefer consolidating and refining styles in `src/renderer/styles/app.css` (note that `app.css` currently has repeated selectors such as `.project-row` and `.worktree-row` across sections—audit and clean up cascade overrides carefully without breaking layout). Only touch TSX markup/classes when structure or alignment requires it.

#### 2.1 Design Tokens, Surfaces & Global Rhythm
- **Files**: `src/renderer/styles/app.css`, `src/renderer/App.tsx`, `src/renderer/components/PaneSplitter.tsx`, `src/renderer/components/Rails.tsx`
- **Tasks**:
  - Refine surface separation across `--bg-app`, `--bg-sidebar`, `--bg-panel`, `--bg-elevated`, `--bg-hover`, `--bg-selected`, `--border`, and `--border-strong` so panels feel crisply layered in both `light-dark()` themes.
  - Apply `font-variant-numeric: tabular-nums` to all numeric indicators (memory chips, tab memory, timestamps, chain/link/file counts, unverified scores).
  - Polish `:focus-visible` rings, subtle splitter hover/active states (`.pane-splitter` / `PaneSplitter.tsx`), and narrow rail alignment (`.sidebar-rail`, `.gate-rail`, `.rail-row`, `.rail-code`, `.rail-queue`).

#### 2.2 Title Bar & Popovers
- **Files**: `src/renderer/components/TitleBar.tsx`, `src/renderer/components/AuthChip.tsx`, `src/renderer/styles/app.css`
- **Tasks**:
  - Align `.titlebar-left` and `.titlebar-right` items (wordmark `.app-name`, `.dev-pill`, data directory `.tb-chip`, memory `.tb-chip`) to a consistent baseline and pill height.
  - Polish `.auth-popover` (and data-dir / memory popovers): consistent internal padding, row spacing, `1px` `--border-strong`, and balanced `box-shadow` for both light and dark modes.

#### 2.3 Sidebar, Worktree Tree & Approval Queue
- **Files**: `src/renderer/components/Sidebar.tsx`, `src/renderer/styles/app.css`
- **Tasks**:
  - Refine `.sidebar-header`, `.project-row`, `.worktree-line`, and `.worktree-row` indentation, vertical rhythm, hover/selected transitions, and `.wt-remove` reveal alignment.
  - Give the two-mark system breathing room: ensure the `8px` activity mark and `.gate-badge` have clean vertical spacing and crisp `1px` borders without crowding.
  - Polish `.approval-queue` at the bottom of the sidebar: clean top divider, scannable `repo  chain-id` tabular alignment, and clear hover underline on `chain-id` (preserving no-button styling).

#### 2.4 Center Workspace: Tab Bar, Chat Cards & Diff Drawer
- **Files**: `src/renderer/components/SessionArea.tsx`, `src/renderer/chat/ChatView.tsx`, `src/renderer/chat/ChatCards.tsx`, `src/renderer/chat/MarkdownView.tsx`, `src/renderer/components/DiffDrawer.tsx`, `src/renderer/styles/app.css`
- **Tasks**:
  - **Tab bar (`.tab-bar`)**: Improve active vs. inactive tab contrast, align `.tab-kind`, state glyph, memory label (`.tab-estimated`), and `.tab-close` hit target cleanly within `38px`.
  - **Chat message flow & composer**: Tune vertical spacing between author headers (`Claude` / `You`), markdown blocks, and cards; refine the composer border/focus state (`Send` / `Stop`) and `Jump to latest` floating pill. Keep full center-column width (no `max-width`).
  - **Chat cards**: Standardize internal padding, border radius, and monospace command/output blocks across Tool call cards, Permission cards, Blocked cards (preserving diagonal-striped header + `2px` crimson border), and Question cards.
  - **Diff drawer (`.diff-drawer`)**: Polish `.diff-resize` handle affordance, `.diff-header` collapsed/expanded states, `.diff-file-row` spacing, and `.diff-line` code readability (keeping the `+` and `-` signs and the bars beside the green and red bands).

#### 2.5 Gate Panel & Modal Sheets
- **Files**: `src/renderer/components/GatePanel.tsx`, `src/renderer/components/Sheet.tsx`, `src/renderer/components/Sheets.tsx`, `src/renderer/components/KeelSetupSheet.tsx`, `src/renderer/components/SetupScreen.tsx`, `src/renderer/styles/app.css`
- **Tasks**:
  - **Gate panel (`.gate-panel`)**: Group Header, Tier 1, Tier 2, Tier 3, Why not ready, Recent denies, and Footer with clear section dividers and aligned label/value pairs.
  - **Sheets & Setup screen**: Standardize `.sheet-title`, `.sheet-text`, `.sheet-form`, and `.sheet-actions` spacing and error state presentation.

---

### Phase 3: Build, Test & Visual Verification

1. Run full static checks, build, and unit/security tests after the final edit:
   ```bash
   npm run typecheck
   npm run build
   npm test
   ```
2. Re-launch the app and capture updated screenshots in **both Dark and Light modes**.
3. Perform a visual audit against Phase 1 baselines and every constraint in Section 2 (contrast, no green on gates and no green verdict on a diff, grayscale card distinction, narrow rails, no `max-width` on chat).

---

### Phase 4: GitHub Showcase Assets & `README.md` Revamp

#### 4.1 Capture & Prepare Screenshots (`docs/images/`)
Create `docs/images/` and save crisp (2x Retina if possible) screenshots with no sensitive paths or personal tokens visible:
1. `docs/images/hero-workspace.png` — Full 3-column window showing multiple worktrees, an active Claude session with cards, Gate Panel, and Approval Queue.
2. `docs/images/gate-and-approval.png` — Close-up of the Trust-tier Gate Panel + sidebar Approval Queue (`Needs your approval in Terminal.app`).
3. `docs/images/feature-cards.png` — Close-up of chat safety cards (`PERMISSION REQUEST` vs `BLOCKED BY KEEL · read-only`).
4. *(Optional)* `docs/images/feature-session.png` — Agent terminal + expanded Diff Drawer.

#### 4.2 Rewrite `README.md`
Replace the current `"Status: design ... No code yet."` stub with:
1. **Header & Hero**: Project title, concise value proposition (macOS desktop ADE for parallel Claude Code sessions + `keel` gate visibility), and `hero-workspace.png`.
2. **Key Features**:
   - Parallel worktree sessions (real terminal + structured chat)
   - Trust-tier Gate Panel & manual Approval Queue (`gate-and-approval.png`)
   - Explicit safety cards & diff visibility (`feature-cards.png`)
3. **Safety & Trust Model**: Clear statement of what `binnacle` does **not** do (never executes `approve`, `push`, or `merge`; never edits code or modifies `keel` evidence/hooks).
4. **Requirements & Getting Started**:
   - Prerequisites: macOS, `keel`, `claude`
   - Commands: `npm install`, `npm run dev`, `npm run build`, `npm run package`, `npm test`
5. **Documentation & License**: Links to `docs/DESIGN.md`, `docs/SCREENS.md`, `docs/UI-DESIGN.md`, and `LICENSE` (Apache-2.0).

---

## 4. Definition of Done

- [ ] `npm run typecheck`, `npm run build`, and `npm test` all pass with zero errors after final edits.
- [ ] Dark and Light mode screenshots visually verified against all `docs/UI-DESIGN.md` rules (no success green on gates and no green verdict on a diff, Tier 1–3 grammar intact, grayscale card distinction intact, `>= 11px` text, no `max-width` on chat).
- [ ] Clean, high-resolution screenshots saved in `docs/images/` with no personal/sensitive paths exposed.
- [ ] `README.md` updated to reflect the implemented app, showcasing screenshots, safety model, and setup instructions.
