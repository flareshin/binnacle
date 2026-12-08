import { artifactTypeOf, type ArtifactContent, type ArtifactList, type ArtifactMeta } from '../../src/shared/artifacts.ts';
import { WORKTREE } from './fixtures.ts';
import { base64Of, encodePng, RgbCanvas, type Rgb } from './png.ts';

const ARTIFACT_WORKTREE = WORKTREE.featLogin;
const NOT_LISTED_REASON = 'This file is not in the current list; refresh the list.';

const REPORT_MD = `# Login rate limit: review report

Branch \`feat-login\` against \`origin/main\`, reviewed at 10:41.

## Summary

The login endpoint now allows five attempts per account in a sliding sixty-second window. The sixth attempt returns \`429 Too Many Requests\` with a \`Retry-After\` header in whole seconds. The limiter runs before the password hash, so a locked account costs no bcrypt round.

## What changed

- \`src/auth/rateLimit.ts\`: a sliding-window limiter keyed on the account id, with an in-memory store behind a small interface.
- \`src/auth/login.ts\`: calls \`rateLimit.check()\` right after the account lookup.
- \`tests/auth/rateLimit.test.ts\`: 12 new tests for the window edge, the header value and an unknown account.

## How it behaves

1. Attempts one to five inside sixty seconds pass through to the password check.
2. The sixth attempt is refused before the hash and logs one line at \`warn\`.
3. When the oldest attempt leaves the window, the next one passes again.

\`\`\`ts
export async function check(accountId: string): Promise<void> {
  const recent = await store.attemptsSince(accountId, now() - WINDOW_MS);
  if (recent >= MAX_ATTEMPTS) throw new RateLimited(retryAfter(recent));
  await store.record(accountId, now());
}
\`\`\`

## Test run

38 tests ran in \`tests/auth\`: 38 passed, 0 failed, 0 skipped. Line coverage of \`src/auth\` rose from 81.4% to 88.9%; see \`out/coverage.csv\`.

## Open questions

- Should an unknown email count against a shared bucket, so probing for accounts is limited too?
- The in-memory store resets on deploy. A Redis store is a follow-up, not part of this branch.

> The force push at 10:42 was blocked by keel (F-force-push); the branch history is unchanged.
`;

const TEST_SUMMARY_JSON = `{
  "suite": "tests/auth",
  "startedAt": "2026-12-07T10:39:12+09:00",
  "durationMs": 2140,
  "tests": 38,
  "pass": 38,
  "fail": 0,
  "skipped": 0,
  "files": [
    { "path": "tests/auth/login.test.ts", "tests": 14, "durationMs": 611 },
    { "path": "tests/auth/rateLimit.test.ts", "tests": 12, "durationMs": 958 },
    { "path": "tests/auth/session.test.ts", "tests": 12, "durationMs": 571 }
  ]
}
`;

const COVERAGE_CSV = `file,statements,branches,functions,lines
src/auth/login.ts,92.3,85.0,100.0,92.1
src/auth/rateLimit.ts,97.8,93.8,100.0,97.6
src/auth/session.ts,84.6,75.0,88.9,84.2
src/auth/middleware.ts,79.1,66.7,85.7,78.8
src/auth/errors.ts,100.0,100.0,100.0,100.0
total,89.4,80.6,94.1,88.9
`;

const REVIEW_NOTES_TXT = `Review notes, feat-login

- rateLimit.check runs after findAccount; an unknown email skips the limiter.
  Decide whether that is acceptable before merge.
- Retry-After rounds up to whole seconds. Matches RFC 9110.
- WINDOW_MS and MAX_ATTEMPTS are exported for the tests only.
- No new dependency.
`;

const PREVIEW_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Too many attempts</title>
  <link rel="stylesheet" href="/assets/auth.css">
</head>
<body>
  <main class="auth-card">
    <h1>Too many sign-in attempts</h1>
    <p>Try again in <span id="retry">42</span> seconds.</p>
    <script>
      const left = document.getElementById('retry');
      setInterval(() => { left.textContent = Math.max(0, left.textContent - 1); }, 1000);
    </script>
  </main>
</body>
</html>
`;

const LOGIN_FLOW_PNG = loginFlowPng();

interface ArtifactFixture {
  id: string;
  name: string;
  modifiedAt: Date;
  body: { kind: 'text'; text: string } | { kind: 'png'; bytes: Uint8Array };
}

const FIXTURES: ArtifactFixture[] = [
  { id: 'f3a9c1e07b52d6f48e1a0c935', name: 'docs/login-rate-limit-report.md', modifiedAt: new Date(2026, 11, 7, 10, 41), body: { kind: 'text', text: REPORT_MD } },
  { id: 'f71d04b8e2c95a3f60d7e2145', name: 'docs/login-flow.png', modifiedAt: new Date(2026, 11, 7, 10, 38), body: { kind: 'png', bytes: LOGIN_FLOW_PNG } },
  { id: 'f0c6e2a94d18b7f35c2e9a615', name: 'out/test-summary.json', modifiedAt: new Date(2026, 11, 7, 10, 36), body: { kind: 'text', text: TEST_SUMMARY_JSON } },
  { id: 'f5b8d3f16a07e4c29b1d8e705', name: 'out/coverage.csv', modifiedAt: new Date(2026, 11, 7, 10, 36), body: { kind: 'text', text: COVERAGE_CSV } },
  { id: 'f9e4a7c20d63b1f58a4c7d025', name: 'notes/review-notes.txt', modifiedAt: new Date(2026, 11, 7, 10, 22), body: { kind: 'text', text: REVIEW_NOTES_TXT } },
  { id: 'f2d7b5e98c41a0f63e8b5c195', name: 'docs/preview.html', modifiedAt: new Date(2026, 11, 7, 9, 51), body: { kind: 'text', text: PREVIEW_HTML } },
];

export function artifactList(worktreeId: string): ArtifactList {
  if (worktreeId !== ARTIFACT_WORKTREE) return { kind: 'read', items: [], more: false };
  return { kind: 'read', items: FIXTURES.map(metaOf), more: false };
}

export function artifactContent(worktreeId: string, artifactId: string): ArtifactContent {
  const fixture = worktreeId === ARTIFACT_WORKTREE ? FIXTURES.find((candidate) => candidate.id === artifactId) : undefined;
  if (fixture === undefined) return { kind: 'refused', reason: NOT_LISTED_REASON };
  if (fixture.body.kind === 'png') return { kind: 'image', mime: 'image/png', dataUrl: `data:image/png;base64,${base64Of(fixture.body.bytes)}` };
  const type = typeOf(fixture.name);
  if (type === 'image') throw new Error(`${fixture.name} is an image name with a text body`);
  return { kind: 'text', format: type, text: fixture.body.text, cut: false };
}

function metaOf(fixture: ArtifactFixture): ArtifactMeta {
  const bytes = fixture.body.kind === 'png' ? fixture.body.bytes.length : new TextEncoder().encode(fixture.body.text).length;
  return { id: fixture.id, name: fixture.name, type: typeOf(fixture.name), bytes, modifiedAt: fixture.modifiedAt.toISOString() };
}

function typeOf(name: string) {
  const type = artifactTypeOf(name);
  if (type === null) throw new Error(`${name} is not an artifact name`);
  return type;
}

function loginFlowPng(): Uint8Array {
  const paper: Rgb = [250, 250, 251];
  const ink: Rgb = [91, 100, 114];
  const faint: Rgb = [196, 201, 209];
  const blueEdge: Rgb = [59, 111, 212];
  const blueFill: Rgb = [232, 238, 249];
  const roseEdge: Rgb = [194, 65, 90];
  const roseFill: Rgb = [251, 233, 236];
  const canvas = new RgbCanvas(480, 270, paper);
  const steps: Array<[x: number, edge: Rgb, fill: Rgb]> = [
    [24, ink, [255, 255, 255]],
    [180, blueEdge, blueFill],
    [336, ink, [255, 255, 255]],
  ];
  for (const [x, edge, fill] of steps) {
    canvas.box(x, 52, 120, 64, edge, fill);
    canvas.fill(x + 16, 72, 88, 6, edge);
    canvas.fill(x + 16, 88, 60, 5, faint);
  }
  canvas.fill(144, 83, 36, 2, ink);
  canvas.fill(300, 83, 36, 2, ink);
  canvas.fill(239, 116, 2, 48, ink);
  canvas.box(180, 164, 120, 56, roseEdge, roseFill);
  canvas.fill(196, 182, 72, 6, roseEdge);
  canvas.fill(196, 198, 50, 5, faint);
  canvas.fill(24, 24, 140, 8, ink);
  canvas.fill(24, 244, 220, 4, faint);
  return encodePng(canvas);
}
