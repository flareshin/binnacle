# binnacle — screens

This file lists the screen content and the rules any visual design must keep. The visual design itself is made elsewhere. Source: [DESIGN.md](DESIGN.md) v0.5.

## Full window

One window, full width at every monitor size, with no side margins.

```
┌─ title bar ── binnacle ──────────────── data: ~/.claude ✓ · binnacle 412 MB ─┐
├──────────────┬──────────────────────────────────────────┬───────────────────┤
│ PROJECTS   + │ feat-login ▸ [Terminal 1] [Chat 1] [Chat 2] [+]│ GATE · feat-login │
│              │ ┌────────────────────────────────────────┐ │ risk  standard    │
│ ▾ web-app    │ │ Claude                                 │ │ gated ✓           │
│  ⎇ feat-login│ │  Tests pass. Running the review.       │ │                   │
│     ● waiting│ │ ┌ tool · Bash ──────────────────────┐  │ │ tests  evidence ✓ │
│   ⎇ fix-cache │ │ │ npm test                     ✓ 2s │  │ │ review PASS       │
│     ◌ working│ │ └───────────────────────────────────┘  │ │  chain r-11c0 (2) │
│ ▸ keel       │ │ ┌ permission ───────────────────────┐  │ │  score 91 ·unverif│
│   ⎇ measure… │ │ │ Edit src/gate/panel.ts            │  │ │ approval  waiting │
│     PASS·auto│ │ │        [Allow once]   [Deny]      │  │ │                   │
│ ▸ api        │ │ └───────────────────────────────────┘  │ │ WHY NOT READY     │
│   ⎇ r-52d9   │ │ ┌ blocked by keel ──────────────────┐  │ │ · approval missing│
│     waiting  │ │ │ git-guard F-force-push            │  │ │                   │
│              │ │ │ git push --force origin main      │  │ │ RECENT DENIES     │
│              │ │ └───────────────────────────────────┘  │ │ 10:42 F-force-push│
│              │ │ You                                    │ │   Chat 1          │
│              │ │  Run the review.                        │ │                   │
│──────────────│ └────────────────────────────────────────┘ │ registry ✓ same   │
│ APPROVAL     │ [ Message…                          ⏎ ]   │                   │
│ QUEUE (2)    ├──────────────────────────────────────────┤                   │
│ web-app r-11c0│ DIFF vs origin/main · 3 files +48 −12   ▾ │                   │
│ api    r-52d9│ src/gate/panel.ts                          │                   │
│              │ - const limit = 64;                        │                   │
│              │ + const limit = LIMIT_BYTES;               │                   │
└──────────────┴──────────────────────────────────────────┴───────────────────┘
```

## Regions

### 1. Title bar
- The keel data directory in use (`KEEL_DATA_DIR`, `KEEL_OVERLAY_DIR`, `CLAUDE_CONFIG_DIR`), with a warning when one changed since last launch.
- binnacle's own memory. Clicking it opens the per-process breakdown.

### 2. Sidebar (left)
- **Projects** (repositories) contain **worktrees**, and worktrees contain sessions.
- **Worktree badge** states, each needing a distinct look:
  - working
  - waiting for input
  - PASS
  - NEEDS_FIXES
  - waiting for approval
  - ready
  - PASS · auto_merge
  - ungated
  - unknown
- **Actions:**
  - add a project;
  - add a worktree from a base branch;
  - remove a worktree, after a confirmation;
  - add a session.
- **Approval queue** (bottom):
  - Entries are chains that passed review and need the owner's approval, each showing its repo and chain id.
  - auto_merge repos never appear here.
  - Clicking an entry opens the native approval dialog (§6). It never starts anything.

### 3. Session area (center)
- **Tabs.** The tab bar shows the sessions of the selected worktree. `[+]` asks which kind to open: Terminal or Chat.
- **Tab marks.** Each tab shows its state (working, waiting for input, ended, error) and its memory.
- **Terminal session.** The real Claude Code CLI in a terminal (xterm.js), with Korean input working.
- **Chat session.** A Claude-app-like conversation bound to this worktree. It has these elements:

| Element | Content | Actions |
|---|---|---|
| Message | Claude's or the owner's text, rendered as markdown without raw HTML and without remote images | — |
| Tool call card | Tool name, input summary, result (✓ or ✗) and duration | Expand to see the full input and output |
| Permission card | What the tool wants to do | Allow once, or Deny. There is no "always allow". |
| Question card | A question with options | Pick an option, or type an answer |
| Blocked card | keel rule id, hook, and the blocked command | None. It must look clearly different from a permission card. |
| Input | Multiline message box | Send, and stop the running turn |

### 4. Diff (bottom of the center, collapsible)
- Shows the changes against the integration base: a file list, then line diffs.
- Read-only.

### 5. Gate panel (right): the selected worktree
- **Header:** the risk class, and whether the repo is gated. Unregistered repos show "ungated", never green.
- **Evidence:** whether tests evidence exists, the review chain (verdict and number of links), and the approval state.
- **Why not ready:** the reasons from `keel evidence check`.
- **Recent denies:** each with its time, rule id and the session tab it came from. Clicking one jumps to that tab.
- **Unverified data:** scores, findings and test counts carry an "unverified" mark and a muted style.
- **Registry:** a warning when the repo's registry row changed.

### 6. Outside the app window
- **Approval dialog.** A native macOS dialog, not drawn by the app. It shows:
  - the repos, the head verdict and the evidence id;
  - the command to type in Terminal.app, `keel approve <id>`;
  - the Touch ID prompt text to expect.
  
  Its only button is Close. It has no copy button and no run button. Only its wording needs design.
- **External link confirm.** A native dialog that shows the full URL before opening.
- **Notifications.** macOS notifications when a session waits for input and when a review verdict lands.

## Rules the visual design must keep

1. **No action anywhere runs approve, push or merge.** The approval queue opens only the native dialog.
2. **There is no owner terminal in the app.** Every terminal tab is an agent session.
3. **Badges, the queue and the panel are display-only.** Nothing may look like a basis for approving.
4. **Three trust levels look different:**
   - signed (approval);
   - keel's judgment (verdict, readiness, denies);
   - unverified (scores, counts).
5. **Blocked cards and permission cards are never confusable.**
6. **Korean input works** in both terminal and chat.
7. **Full width at every monitor size.**
