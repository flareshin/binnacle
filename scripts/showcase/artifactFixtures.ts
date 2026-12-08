import { artifactFilterText, artifactTypeOf, type ArtifactContent, type ArtifactList, type ArtifactMeta, type ArtifactPicture } from '../../src/shared/artifacts.ts';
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

const REPORT_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Login rate limit: test run</title>
<style>
  :root { color-scheme: light dark; --ink: #1d2330; --muted: #5b6472; --rule: #d9dde3; --card: #f5f6f8; --rose: #c2415a; }
  @media (prefers-color-scheme: dark) { :root { --ink: #e6e8ec; --muted: #9aa3b1; --rule: #343a46; --card: #20242c; --rose: #e2788c; } body { background: #16191f; } }
  body { margin: 0; padding: 20px 18px; font: 14px/1.55 -apple-system, system-ui, sans-serif; color: var(--ink); }
  h1 { font-size: 19px; margin: 0 0 4px; }
  .meta { color: var(--muted); font-size: 12px; margin-bottom: 16px; }
  h2 { font-size: 15px; margin: 20px 0 8px; padding-bottom: 4px; border-bottom: 1px solid var(--rule); }
  .stats { display: flex; flex-wrap: wrap; gap: 8px; }
  .stat { flex: 1 1 90px; padding: 8px 10px; border-radius: 8px; background: var(--card); }
  .stat b { display: block; font-size: 18px; }
  .stat span { color: var(--muted); font-size: 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  td, th { text-align: left; padding: 4px 6px; border-bottom: 1px solid var(--rule); }
  td:last-child, th:last-child { text-align: right; font-variant-numeric: tabular-nums; }
  .note { border-left: 3px solid var(--rose); padding: 4px 10px; color: var(--muted); }
</style>
<script>document.title = 'scripts are off in the rendered view';</script>
</head>
<body>
<h1>Login rate limit: test run</h1>
<div class="meta">feat-login · tests/auth · 2026-12-07 10:39</div>
<div class="stats">
  <div class="stat"><b>38</b><span>tests</span></div>
  <div class="stat"><b>0</b><span>failed</span></div>
  <div class="stat"><b>88.9%</b><span>line coverage</span></div>
</div>
<h2>Files</h2>
<table>
  <tr><th>file</th><th>tests</th><th>ms</th></tr>
  <tr><td>login.test.ts</td><td>14</td><td>611</td></tr>
  <tr><td>rateLimit.test.ts</td><td>12</td><td>958</td></tr>
  <tr><td>session.test.ts</td><td>12</td><td>571</td></tr>
</table>
<h2>Coverage</h2>
<table>
  <tr><th>file</th><th>lines</th></tr>
  <tr><td>src/auth/login.ts</td><td>92.1</td></tr>
  <tr><td>src/auth/rateLimit.ts</td><td>97.6</td></tr>
  <tr><td>src/auth/session.ts</td><td>84.2</td></tr>
  <tr><td>src/auth/middleware.ts</td><td>78.8</td></tr>
</table>
<h2>Open question</h2>
<p class="note">An unknown email skips the limiter. Decide before merge whether probing for accounts should count against a shared bucket.</p>
<img src="https://example.com/tracking.png" alt="">
</body>
</html>
`;

const FLOW_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120">
  <rect x="8" y="36" width="64" height="40" rx="6" fill="#e8eef9" stroke="#3b6fd4"/>
  <text x="40" y="60" font-family="sans-serif" font-size="11" text-anchor="middle">login</text>
  <rect x="168" y="36" width="64" height="40" rx="6" fill="#fbe9ec" stroke="#c2415a"/>
  <text x="200" y="60" font-family="sans-serif" font-size="11" text-anchor="middle">429</text>
  <path d="M72 56 H168" stroke="#5b6472" stroke-width="2" marker-end="url(#arrow)"/>
  <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#5b6472"/></marker></defs>
  <text x="120" y="48" font-family="sans-serif" font-size="10" text-anchor="middle" fill="#5b6472">6th try</text>
  <script>alert(1)</script>
</svg>
`;

const LOGIN_FLOW_PNG = loginFlowPng();
const NO_PICTURE: ArtifactPicture = { kind: 'refused', reason: 'The showcase has no picture of this file.' };

interface ArtifactFixture {
  id: string;
  name: string;
  modifiedAt: Date;
  body: { kind: 'text'; text: string } | { kind: 'png'; bytes: Uint8Array };
}

const FIXTURES: ArtifactFixture[] = [
  { id: 'f3a9c1e07b52d6f48e1a0c935', name: 'docs/login-rate-limit-report.md', modifiedAt: new Date(2026, 11, 7, 10, 41), body: { kind: 'text', text: REPORT_MD } },
  { id: 'f8a1c6d03e57b9f24d6a1b835', name: 'out/test-report.html', modifiedAt: new Date(2026, 11, 7, 10, 40), body: { kind: 'text', text: REPORT_HTML } },
  { id: 'f71d04b8e2c95a3f60d7e2145', name: 'docs/login-flow.png', modifiedAt: new Date(2026, 11, 7, 10, 38), body: { kind: 'png', bytes: LOGIN_FLOW_PNG } },
  { id: 'f0c6e2a94d18b7f35c2e9a615', name: 'out/test-summary.json', modifiedAt: new Date(2026, 11, 7, 10, 36), body: { kind: 'text', text: TEST_SUMMARY_JSON } },
  { id: 'f5b8d3f16a07e4c29b1d8e705', name: 'out/coverage.csv', modifiedAt: new Date(2026, 11, 7, 10, 36), body: { kind: 'text', text: COVERAGE_CSV } },
  { id: 'f4c9e1b76a28d0f53b7c4e925', name: 'docs/rate-limit-flow.svg', modifiedAt: new Date(2026, 11, 7, 10, 30), body: { kind: 'text', text: FLOW_SVG } },
  { id: 'f9e4a7c20d63b1f58a4c7d025', name: 'notes/review-notes.txt', modifiedAt: new Date(2026, 11, 7, 10, 22), body: { kind: 'text', text: REVIEW_NOTES_TXT } },
  { id: 'f2d7b5e98c41a0f63e8b5c195', name: 'docs/preview.html', modifiedAt: new Date(2026, 11, 7, 9, 51), body: { kind: 'text', text: PREVIEW_HTML } },
];

export const SHOWCASE_PICTURES_GLOBAL = 'showcasePictures';

export function showcaseStamp(artifactId: string): string {
  return `showcase:${artifactId}`;
}

export function renderedFixtures(): Array<{ id: string; name: string; source: string }> {
  return FIXTURES.flatMap((fixture) => (fixture.body.kind === 'text' && typeOf(fixture.name) === 'source' ? [{ id: fixture.id, name: fixture.name, source: fixture.body.text }] : []));
}

export const SHOWCASE_PANEL_WIDTH = 257;
export const SHOWCASE_WIDE_WIDTH = 1200;

export function showcasePictureKey(artifactId: string, width: number): string {
  return `${artifactId}@${width > SHOWCASE_PANEL_WIDTH * 2 ? SHOWCASE_WIDE_WIDTH : SHOWCASE_PANEL_WIDTH}`;
}

export function artifactPicture(worktreeId: string, artifactId: string, width: number): ArtifactPicture {
  if (worktreeId !== ARTIFACT_WORKTREE || !FIXTURES.some((fixture) => fixture.id === artifactId)) return { kind: 'refused', reason: NOT_LISTED_REASON };
  const pictures = (globalThis as Record<string, unknown>)[SHOWCASE_PICTURES_GLOBAL] as Record<string, ArtifactPicture> | undefined;
  return pictures?.[showcasePictureKey(artifactId, width)] ?? NO_PICTURE;
}

export function artifactList(worktreeId: string, filter: string): ArtifactList {
  const wanted = artifactFilterText(filter);
  if (worktreeId !== ARTIFACT_WORKTREE) return { kind: 'read', items: [], more: false, filter: wanted };
  const matching = FIXTURES.filter((fixture) => fixture.name.toLowerCase().includes(wanted.toLowerCase()));
  return { kind: 'read', items: matching.map(metaOf), more: false, filter: wanted };
}

export function artifactContent(worktreeId: string, artifactId: string): ArtifactContent {
  const fixture = worktreeId === ARTIFACT_WORKTREE ? FIXTURES.find((candidate) => candidate.id === artifactId) : undefined;
  if (fixture === undefined) return { kind: 'refused', reason: NOT_LISTED_REASON };
  if (fixture.body.kind === 'png') return { kind: 'image', mime: 'image/png', dataUrl: `data:image/png;base64,${base64Of(fixture.body.bytes)}` };
  const type = typeOf(fixture.name);
  if (type === 'image') throw new Error(`${fixture.name} is an image name with a text body`);
  return { kind: 'text', format: type, text: fixture.body.text, cut: false, stamp: showcaseStamp(fixture.id) };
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
