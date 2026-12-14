import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { clampDrawerHeight, drawerMaxPx, layoutMode, neighborId, railErrorLines, SESSION_STRIP_PX, SESSION_TAB_BAR_PX, shownDrawerHeight } from '../src/renderer/state/layout.ts';
import { gateBadgeLabel, gateRowValue } from '../src/renderer/state/gateText.ts';
import { GATE_BADGE_CODES } from '../src/renderer/state/viewModel.ts';

test('below 1100 px the gate panel is a rail; below 900 px the sidebar is a rail too', () => {
  assert.equal(layoutMode(1440), 'full');
  assert.equal(layoutMode(1100), 'full');
  assert.equal(layoutMode(1099), 'gate-rail');
  assert.equal(layoutMode(1000), 'gate-rail');
  assert.equal(layoutMode(900), 'gate-rail');
  assert.equal(layoutMode(899), 'compact');
  assert.equal(layoutMode(850), 'compact');
});

test('the diff drawer height stays between 220 px and the center column less the tab bar and a 172 px strip of the session', () => {
  assert.equal(clampDrawerHeight(100, 1000), 220);
  assert.equal(clampDrawerHeight(300.4, 1000), 300);
  assert.equal(clampDrawerHeight(900, 1000), 790);
  assert.equal(drawerMaxPx(1000), 1000 - 38 - 172);
  assert.equal(drawerMaxPx(450), 240);
  assert.equal(drawerMaxPx(400), 220);
  assert.equal(clampDrawerHeight(300, 350), 220);
});

test('the tallest toggle shows the largest height and leaves the dragged one to come back to', () => {
  assert.equal(shownDrawerHeight(300, true, 1000), 790);
  assert.equal(shownDrawerHeight(300, false, 1000), 300);
  assert.equal(shownDrawerHeight(900, false, 700), 490);
  assert.equal(shownDrawerHeight(300, true, 0), 220);
});

test('under the tallest drawer the session strip holds the empty state top padding, heading, a two-line warning, the start buttons as drawn and the session-cap line under them, measured from the stylesheet', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  const px = (pattern: RegExp) => Number(pattern.exec(css)?.[1]);
  const lineHeight = px(/#root \{[^}]*line-height: ([\d.]+);/);
  const bodyFont = px(/#root \{[^}]*font-size: (\d+)px;/);
  const padding = px(/\n\.empty-state\.session-start \{[^}]*padding-top: (\d+)px;/);
  const capLineFont = px(/\n\.placeholder-note \{[^}]*font-size: (\d+)px;/);
  const gap = px(/\n\.empty-state\.session-start \{[^}]*gap: (\d+)px;/);
  const warningFont = px(/\n\.pending-note \{[^}]*font-size: (\d+)px;/);
  const buttonMin = px(/\n\.btn-ui \{[^}]*min-height: (\d+)px;/);
  const buttonPadding = px(/\n\.btn-ui \{[^}]*padding: (\d+)px \d+px;/);
  const buttonBorder = px(/\n\.btn-ui \{[^}]*border: (\d+)px solid/);
  const button = Math.max(buttonMin, bodyFont * lineHeight + 2 * buttonPadding + 2 * buttonBorder);
  const warningLines = 2;
  const rowGap = px(/\.session-start \.empty-actions \{[^}]*gap: (\d+)px;/);
  const needed = padding + bodyFont * lineHeight + gap + warningLines * warningFont * lineHeight + gap + 2 * button + rowGap + gap + capLineFont * lineHeight;
  assert.ok(Number.isFinite(needed), 'every measure was read from the stylesheet');
  assert.ok(SESSION_STRIP_PX >= Math.ceil(needed), `${SESSION_STRIP_PX} px strip, ${needed} px needed`);
  assert.equal(px(/--tabbar-height: (\d+)px;/), SESSION_TAB_BAR_PX);
});

test('a short session strip keeps the start buttons together and drops the explanations as a group', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.empty-state\.session-start \{[^}]*container: session-start \/ size;/);
  assert.match(css, /\.session-choice p \{\n  display: none;/);
  const expanded = css.match(/@container session-start \(min-height: (\d+)px\) \{([\s\S]*?)\n\}/);
  assert.ok(expanded && Number(expanded[1]) > SESSION_STRIP_PX);
  assert.match(expanded[2]!, /\.session-choice p \{\n    display: block;/);
});

test('worktree navigation wraps and starts from an end when nothing is selected', () => {
  const ids = ['w1', 'w2', 'w3'];
  assert.equal(neighborId(ids, 'w2', 1), 'w3');
  assert.equal(neighborId(ids, 'w3', 1), 'w1');
  assert.equal(neighborId(ids, 'w1', -1), 'w3');
  assert.equal(neighborId(ids, null, 1), 'w1');
  assert.equal(neighborId(ids, null, -1), 'w3');
  assert.equal(neighborId([], null, 1), null);
});

test('gate badges read as words for VoiceOver, and every rail code has a label', () => {
  assert.equal(gateBadgeLabel('NEEDS_FIXES'), 'gate: needs fixes');
  assert.equal(gateBadgeLabel('needs approval'), 'gate: needs approval');
  assert.equal(gateBadgeLabel('push-ready*'), 'gate: push-ready');
  assert.equal(gateBadgeLabel(null), 'gate: checking…');
  for (const badge of Object.keys(GATE_BADGE_CODES)) assert.doesNotMatch(gateBadgeLabel(badge as never), /\*|_/);
});

test('keyboard focus draws a 2px sky ring and no rule removes an outline', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /:focus-visible \{\n  outline: 2px solid var\(--sky\);/);
  assert.doesNotMatch(css, /outline:\s*(none|0)\b/);
});

test('the approval queue names each gated worktree whose show could not be read instead of dropping it', async () => {
  const { queueUnreadText } = await import('../src/renderer/state/gateText.ts');
  assert.equal(queueUnreadText({ worktreeId: 'w1', rootRunId: 'rv-20261207T101712Z-f58ac8', detail: 'exit 2: no origin' }, 'feat-login'), 'feat-login rv-20261207T101712Z-f58ac8: keel evidence show could not be read (exit 2: no origin)');
  assert.equal(queueUnreadText({ worktreeId: 'w1', rootRunId: null, detail: 'timed out' }, 'feat-login'), 'feat-login: keel evidence show could not be read (timed out)');
});

test('a modal sheet is centred: the global margin reset would pin it to the top-left corner', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\* \{\n  box-sizing: border-box;\n  margin: 0;/);
  const sheetRule = css.slice(css.indexOf('\ndialog.sheet {'), css.indexOf('}', css.indexOf('\ndialog.sheet {')));
  assert.match(sheetRule, /\n  margin: auto;/);
});

test('a sheet taller than the window keeps its action row in view at the bottom while the rest scrolls, over the sheet background and its bottom padding', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.ok(css.includes('  box-shadow: var(--shadow-overlay);\n  scroll-padding-bottom: 64px;\n}\n\ndialog.sheet:modal {'));
  assert.ok(css.includes('\ndialog.sheet > .sheet-actions {\n  position: sticky;\n  bottom: -18px;\n  margin-bottom: -18px;\n  padding-bottom: 18px;\n  background: var(--bg-panel);\n}\n'));
  assert.ok(css.includes('\ndialog.sheet {\n  margin: auto;\n  width: min(520px, 90vw);\n  padding: 20px 22px 18px;\n  border: 1px solid var(--border-strong);\n  border-radius: 10px;\n  background: var(--bg-panel);\n'));
});

test('a sheet select opts its button and its option list out of the system menu, so the list is drawn in the app theme', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.field select,\n\.field select::picker\(select\) \{\n  appearance: base-select;/);
  const start = css.indexOf('\n\n.field select::picker(select) {');
  assert.notEqual(start, -1, 'the option list has a rule');
  const listRule = css.slice(start, css.indexOf('}', start));
  assert.match(listRule, /\n  background: var\(--bg-elevated\);/);
  assert.match(listRule, /\n  width: anchor-size\(width\);\n  max-height: 240px;\n  overflow-y: auto;/);
});

test('a sheet select draws the open-list arrow with the glyph the diff drawer, the tool rows and the project tree use', async () => {
  const { readFileSync } = await import('node:fs');
  const source = (file: string) => readFileSync(new URL(`../src/renderer/${file}`, import.meta.url), 'utf8');
  const DISCLOSURE_GLYPH = '\u25BE';
  for (const file of ['components/DiffDrawer.tsx', 'components/Sidebar.tsx', 'chat/ChatCards.tsx']) assert.ok(source(file).includes(DISCLOSURE_GLYPH), `${file} draws the disclosure glyph`);
  const css = source('styles/app.css');
  const start = css.indexOf('\n.field select::picker-icon {');
  assert.notEqual(start, -1, 'the arrow has a rule');
  const arrowRule = css.slice(start, css.indexOf('}', start));
  assert.ok(arrowRule.includes(`\n  content: '${DISCLOSURE_GLYPH}' / '';`), 'the arrow is the disclosure glyph with empty alternative text, so it is not read aloud');
  assert.match(arrowRule, /\n  font-family: var\(--font-sans\);\n  color: var\(--text-secondary\);/);
});

test('question text, answer chips and chat notices wrap an unbroken string instead of running past the chat column', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  for (const selector of ['.question-text', '.answer-chip', '.chat-notice']) {
    const start = css.indexOf(`\n${selector} {`);
    assert.notEqual(start, -1, `${selector} has a rule`);
    assert.match(css.slice(start, css.indexOf('}', start)), /\n  overflow-wrap: anywhere;/, selector);
  }
});

test('a sheet names itself with a level-1 heading, the first heading in a modal', async () => {
  const { readFileSync } = await import('node:fs');
  const sheet = readFileSync(new URL('../src/renderer/components/Sheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /<h1 id=\{titleId\} className="sheet-title">/);
});

test('while keel is being read, a gate panel row shows checking… instead of the last value', () => {
  assert.equal(gateRowValue('PASS', true), 'checking…');
  assert.equal(gateRowValue('PASS', false), 'PASS');
  assert.equal(gateRowValue(null, false), null);
});

test('pane widths fit the window: stored widths are clamped to their limits and shrink, gate first, so the center keeps 440 px', async () => {
  const { CENTER_MIN_PX, fitPaneWidths, RAIL_PX } = await import('../src/renderer/state/layout.ts');
  const both = { sidebar: true, gate: true };
  assert.deepEqual(fitPaneWidths({ sidebar: null, gate: null }, 1440, both), { sidebar: 248, gate: 288 });
  assert.deepEqual(fitPaneWidths({ sidebar: 999, gate: 10 }, 1920, both), { sidebar: 320, gate: 248 });
  const tight = fitPaneWidths({ sidebar: 320, gate: 360 }, 1100, both);
  assert.deepEqual(tight, { sidebar: 320, gate: 340 });
  assert.equal(tight.sidebar + tight.gate + CENTER_MIN_PX, 1100);
  assert.deepEqual(fitPaneWidths({ sidebar: 320, gate: 360 }, 900, { sidebar: true, gate: false }), { sidebar: 320, gate: RAIL_PX.gate });
  assert.deepEqual(fitPaneWidths({ sidebar: 320, gate: 360 }, 850, { sidebar: false, gate: false }), { sidebar: RAIL_PX.sidebar, gate: RAIL_PX.gate });
  for (const width of [1100, 1180, 1280, 1440, 1920, 2560, 3440]) {
    const tracks = fitPaneWidths({ sidebar: 320, gate: 360 }, width, both);
    assert.ok(tracks.sidebar + tracks.gate + CENTER_MIN_PX <= width, `${width}: ${JSON.stringify(tracks)}`);
  }
});

test('a dragged pane is clamped by its limits and by the room the center needs next to the other pane', async () => {
  const { clampPaneWidth, paneMaxPx } = await import('../src/renderer/state/layout.ts');
  assert.equal(clampPaneWidth('sidebar', 100, 1440, 288), 210);
  assert.equal(clampPaneWidth('sidebar', 300.6, 1440, 288), 301);
  assert.equal(clampPaneWidth('sidebar', 900, 1440, 288), 320);
  assert.equal(clampPaneWidth('gate', 900, 1100, 320), 340);
  assert.equal(paneMaxPx('gate', 1440, 248), 360);
  assert.equal(paneMaxPx('gate', 1000, 320), 248);
});

test('guard: every workspace grid gives the center a fixed minimum, so wide chat content cannot push the gate column out', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  const grids = [...css.matchAll(/\.workspace[^{]*\{[^}]*grid-template-columns: ([^;]+);/g)].map((match) => match[1] ?? '');
  assert.equal(grids.length, 4);
  for (const columns of grids) assert.match(columns, / minmax\(var\(--center-min\), 1fr\) /);
});

test('the layout constants match the CSS grid variables', async () => {
  const { readFileSync } = await import('node:fs');
  const { CENTER_MIN_PX, RAIL_PX } = await import('../src/renderer/state/layout.ts');
  const { PANE_LIMITS } = await import('../src/shared/paneWidths.ts');
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, new RegExp(`--center-min: ${CENTER_MIN_PX}px;`));
  assert.match(css, new RegExp(`--sidebar-rail-width: ${RAIL_PX.sidebar}px;`));
  assert.match(css, new RegExp(`--gate-rail-width: ${RAIL_PX.gate}px;`));
  assert.match(css, new RegExp(`--sidebar-width: ${PANE_LIMITS.sidebar.default}px;`));
  assert.match(css, new RegExp(`--gate-width: ${PANE_LIMITS.gate.default}px;`));
});

test('a stored pane width is an integer within its limits, or null for the default', async () => {
  const { isPaneSide, isStoredPaneWidth } = await import('../src/shared/paneWidths.ts');
  assert.equal(isPaneSide('sidebar'), true);
  assert.equal(isPaneSide('center'), false);
  assert.equal(isStoredPaneWidth('sidebar', null), true);
  assert.equal(isStoredPaneWidth('sidebar', 210), true);
  assert.equal(isStoredPaneWidth('sidebar', 209), false);
  assert.equal(isStoredPaneWidth('gate', 360), true);
  assert.equal(isStoredPaneWidth('gate', 361), false);
  assert.equal(isStoredPaneWidth('gate', 300.5), false);
  assert.equal(isStoredPaneWidth('gate', '300'), false);
});

test('at rail width the sidebar\'s two error lines are drawn as banners; wider windows keep them in the sidebar', () => {
  assert.deepEqual(railErrorLines('compact', 'Already added: /r', null), [{ kind: 'add-project', text: 'Already added: /r' }]);
  assert.deepEqual(railErrorLines('compact', null, 'Close its tabs first'), [{ kind: 'archive', text: 'Close its tabs first' }]);
  assert.deepEqual(railErrorLines('compact', 'a', 'b'), [
    { kind: 'add-project', text: 'a' },
    { kind: 'archive', text: 'b' },
  ]);
  assert.deepEqual(railErrorLines('compact', null, null), []);
  assert.deepEqual(railErrorLines('gate-rail', 'a', 'b'), []);
  assert.deepEqual(railErrorLines('full', 'a', 'b'), []);
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('  const railErrors = railErrorLines(mode, addProjectError, shownArchiveError(archiveError, sessions));\n'));
  assert.match(app, /\{railErrors\.map\(\(line\) => \(\n\s+<div className="global-banner notice-banner" role="alert" key=\{line\.kind\}>\n\s+<span>\{line\.text\}<\/span>\n\s+<button type="button" className="link-btn" onClick=\{\(\) => dismissRailError\(line\.kind\)\}>/);
  assert.ok(app.includes("  const dismissRailError = (kind: SidebarErrorKind) => (kind === 'add-project' ? setAddProjectError(null) : setArchiveError(null));\n"));
  assert.ok(app.includes('[installFailure, readyUpdate, nothingNeedsYouShown, noticeBanners, railErrors.length]'), 'an error banner that held focus hands it on when it is dismissed and when a wider window moves the line back into the sidebar');
});

test('a short chat keeps the composer reachable under Tallest, including Codex draft buttons', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.chat-pane \{[^}]*container: chat-pane \/ size;[^}]*overflow-y: auto;/);
  const compactJump = /@container chat-pane \(max-height: 240px\)[\s\S]*?\.jump-latest \{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(compactJump, /padding-block: 2px;/);
  assert.doesNotMatch(compactJump, /position:|bottom:/);
  assert.match(css, /@container chat-pane \(max-height: 240px\)[\s\S]*?\.chat-input \{[^}]*max-height: 40px;/);
  assert.match(css, /@container codex-start \(max-height: 86px\)[\s\S]*?\.codex-welcome p \{\s*display: none;/);
});

test('worktree actions collapse to icons by tab bar width and session descriptions use a grid only with enough space', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.tab-bar \{[^}]*container: session-bar \/ inline-size;/);
  assert.match(css, /@container session-bar \(max-width: \d+px\) \{\s*\.worktree-action span \{\s*display: none;/);
  assert.match(css, /@container session-start \(min-width: \d+px\) and \(min-height: \d+px\) \{[\s\S]*?\.session-start \.empty-actions \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
});

test('Tallest leaves room for the jump button and a one-line send refusal under the wrapped composer', () => {
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  const compact = css.split('@container chat-pane (max-height: 240px) {')[1]!.split('\n}')[0]!;
  const measure = (pattern: RegExp) => Number(pattern.exec(compact)?.[1]);
  const log = measure(/\.chat-scroll \{[^}]*min-height: (\d+)px;/);
  const gapRule = /\.chat-composer \{[^}]*gap: (\d+)px;/;
  const errorGap = Number((gapRule.exec(compact) ?? gapRule.exec(css))?.[1]);
  const editor = measure(/\.chat-input \{[^}]*max-height: (\d+)px;/);
  const padding = measure(/\.chat-composer \{[^}]*padding-block: (\d+)px;/);
  const footerGap = measure(/\.chat-box-footer \{[^}]*row-gap: (\d+)px;/);
  const footerPadding = measure(/\.chat-box-footer \{[^}]*padding-block: (\d+)px;/);
  const wrappedFooter = 22 + 27 + footerGap + 2 * footerPadding + 1;
  const refusal = 12 * 1.45;
  const jumpPadding = measure(/\.jump-latest \{[^}]*padding-block: (\d+)px;/);
  const jumpFont = Number(/\.jump-latest \{[^}]*font-size: (\d+)px;/.exec(css)?.[1]);
  const jump = Math.ceil(jumpFont * 1.45 + 2 * jumpPadding + 2);
  const needed = log + jump + 2 * padding + editor + wrappedFooter + 3 + errorGap + refusal;
  assert.ok(needed <= SESSION_STRIP_PX, 'wrapped composer and refusal need ' + needed + 'px');
});
