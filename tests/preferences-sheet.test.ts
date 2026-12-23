import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BinaryView } from '../src/shared/ipc.ts';
import { readFileSync } from 'node:fs';
import { DEFAULT_PREFERENCES, isPreferencesPatch, terminalFontStack, type Preferences, type PreferencesPatch } from '../src/shared/preferences.ts';
import type { UpdateState, UpdateView } from '../src/shared/update.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { PreferencesSheet, scrollbackChoices } = await importTsx<{
  PreferencesSheet: FunctionComponent<Record<string, unknown>> & ((props: Record<string, unknown>) => ReactElement);
  scrollbackChoices: (current: number) => number[];
}>('src/renderer/components/PreferencesSheet.tsx');

const BINARIES: BinaryView[] = [
  { name: 'claude', path: '/Users/owner/.local/bin/claude', searched: [] },
  { name: 'keel', path: null, searched: ['/Users/owner/.claude/bin/keel'] },
];

const IDLE: UpdateState = { phase: 'idle', checkedAt: null, foundNothing: false };

function updateView(state: UpdateState = IDLE, installFailure: string | null = null): UpdateView {
  return { runningVersion: '0.1.0', automatic: true, state, installFailure };
}

function renderSheet(preferences: Preferences, update: UpdateView | null = updateView(), runningSessions = 0, installFailure: string | null = null): string {
  const noop = () => {};
  return renderToStaticMarkup(
    createElement(PreferencesSheet, { preferences, binaries: BINARIES, claudeChoice: { saved: null, atStart: null }, onChooseClaude: async () => ({ status: 'cancelled' as const }), onClearClaudeChoice: () => {}, onChange: noop, onDismiss: noop, update, runningSessions, installFailure, onCheckNow: noop, onRestartToUpdate: noop, onDismissInstallFailure: noop, loginShell: null, dataDirs: [], metrics: null }),
  );
}

function selectedOptions(html: string): string[] {
  return [...html.matchAll(/<option value="([^"]+)" selected="">/g)].map((match) => match[1]!);
}

test('the sheet shows the stored theme, font, size and scrollback as the current choices', () => {
  const html = renderSheet({ theme: 'dark', terminalFontFamily: 'JetBrains Mono', terminalFontSize: 16, terminalScrollback: 10_000, terminalScreenReader: false, checkForUpdates: true, noticeSound: true, editor: 'none' });
  assert.deepEqual(selectedOptions(html), ['dark', '16', '10000', 'none']);
  assert.deepEqual(selectedOptions(renderSheet({ ...DEFAULT_PREFERENCES, editor: 'cursor' })).at(-1), 'cursor');
  assert.match(html, /<input[^>]* value="JetBrains Mono"/);
  assert.match(html, /<h1[^>]*>Settings<\/h1>/);
});

test('the fixed values are shown as text with no control: binary paths and the chat permission mode', () => {
  const html = renderSheet(DEFAULT_PREFERENCES);
  assert.match(html, /in use<\/span><span class="kv-v">\/Users\/owner\/\.local\/bin\/claude</);
  assert.doesNotMatch(html, /◇<\/span> claude</);
  assert.match(html, /keel<\/span><span class="kv-v">not found</);
  assert.match(html, /chat permission mode<\/span><span class="kv-v">default</);
  assert.equal([...html.matchAll(/<input/g)].length, 4);
  assert.equal([...html.matchAll(/<input type="checkbox"/g)].length, 3);
  assert.equal([...html.matchAll(/<select/g)].length, 4);
});

test('Reset to defaults is disabled only while every preference is the default', () => {
  assert.match(renderSheet(DEFAULT_PREFERENCES), /<button[^>]* disabled=""[^>]*>Reset to defaults</);
  assert.doesNotMatch(renderSheet({ ...DEFAULT_PREFERENCES, terminalFontSize: 14 }), /<button[^>]* disabled=""[^>]*>Reset to defaults</);
});

test('a stored scrollback that is not a preset still appears as a choice, in order', () => {
  assert.deepEqual(scrollbackChoices(5000), [1000, 2000, 5000, 10_000, 20_000]);
  assert.deepEqual(scrollbackChoices(8000), [1000, 2000, 5000, 8000, 10_000, 20_000]);
});

test('every offered font size and scrollback choice is one main accepts', () => {
  const html = renderSheet(DEFAULT_PREFERENCES);
  const sizes = [...html.matchAll(/<option value="(\d+)"[^>]*>\d+ px</g)].map((match) => Number(match[1]));
  assert.deepEqual(sizes, [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
  for (const terminalFontSize of sizes) assert.equal(isPreferencesPatch({ terminalFontSize }), true, String(terminalFontSize));
  for (const terminalScrollback of scrollbackChoices(5000)) assert.equal(isPreferencesPatch({ terminalScrollback }), true, String(terminalScrollback));
});

test('a font name is quoted into the stack with fixed fallbacks, and a name that could leave the quotes is refused', () => {
  assert.equal(terminalFontStack('JetBrains Mono'), '"JetBrains Mono", ui-monospace, Menlo, "Symbols Nerd Font Mono", "MesloLGS NF", "MesloLGS Nerd Font Mono", monospace');
  for (const terminalFontFamily of ['Menlo"', 'a\\b', 'Menlo, serif', ' Menlo', 'Menlo ', '', 'x'.repeat(65)]) {
    assert.equal(isPreferencesPatch({ terminalFontFamily }), false, JSON.stringify(terminalFontFamily));
  }
  for (const terminalFontFamily of ['SF Mono', 'Menlo', 'JetBrainsMono Nerd Font', 'Fira_Code-Retina', 'M. 1m']) {
    assert.equal(isPreferencesPatch({ terminalFontFamily }), true, terminalFontFamily);
  }
});

type ElementProps = Record<string, unknown> & { children?: unknown };

function elementsIn(node: unknown): Array<ReactElement<ElementProps>> {
  if (Array.isArray(node)) return node.flatMap(elementsIn);
  if (typeof node !== 'object' || node === null || !('props' in node)) return [];
  const element = node as ReactElement<ElementProps>;
  return [element, ...elementsIn(element.props.children)];
}

function checkboxLabelled(elements: Array<ReactElement<ElementProps>>, text: string): ReactElement<ElementProps> {
  const label = elements.find((element) => element.type === 'label' && elementsIn(element.props.children).some((child) => child.type === 'span' && child.props.children === text));
  const checkbox = elementsIn(label?.props.children).find((element) => element.type === 'input' && element.props.type === 'checkbox');
  assert.ok(checkbox, text);
  return checkbox;
}

function sheetElements(preferences: Preferences, onChange: (patch: PreferencesPatch) => void): Array<ReactElement<ElementProps>> {
  return elementsIn(PreferencesSheet({ preferences, binaries: BINARIES, claudeChoice: { saved: null, atStart: null }, onChooseClaude: async () => ({ status: 'cancelled' as const }), onClearClaudeChoice: () => {}, onChange, onDismiss: () => {}, update: updateView(), runningSessions: 0, onCheckNow: () => {}, onRestartToUpdate: () => {} }));
}

test('picking a theme, a font size or a scrollback sends that one field, in the order of the selects', () => {
  const sent: PreferencesPatch[] = [];
  const selects = sheetElements(DEFAULT_PREFERENCES, (patch) => sent.push(patch)).filter((element) => element.type === 'select');
  assert.equal(selects.length, 4);
  const picks = ['dark', '18', '10000', 'vscode'];
  selects.forEach((select, index) => (select.props.onChange as (event: unknown) => void)({ target: { value: picks[index] } }));
  assert.deepEqual(sent, [{ theme: 'dark' }, { terminalFontSize: 18 }, { terminalScrollback: 10_000 }, { editor: 'vscode' }]);
  const refused: PreferencesPatch[] = [];
  const editorSelect = sheetElements(DEFAULT_PREFERENCES, (patch) => refused.push(patch)).filter((element) => element.type === 'select').at(-1)!;
  (editorSelect.props.onChange as (event: unknown) => void)({ target: { value: '/Applications/Calculator.app' } });
  assert.deepEqual(refused, []);
  assert.equal(isPreferencesPatch({ editor: 'sublime' }), false);
  assert.match(renderSheet(DEFAULT_PREFERENCES), /<span>Editor<\/span><select><option value="none" selected="">None<\/option><option value="vscode">Visual Studio Code<\/option><option value="cursor">Cursor<\/option><option value="xcode">Xcode<\/option><\/select>/);
});

test('Reset to defaults hands keyboard focus to Close, since the reset button disables itself, and a worktree row keeps its remove buttons focusable while they are not shown', () => {
  const sheet = readFileSync(new URL('../src/renderer/components/PreferencesSheet.tsx', import.meta.url), 'utf8');
  assert.ok(sheet.includes('          onReset={() => {\n            closeButton.current?.focus();\n            onChange({ ...DEFAULT_PREFERENCES });\n            fontField.current?.showSaved(DEFAULT_PREFERENCES.terminalFontFamily);\n          }}\n'));
  assert.ok(sheet.includes('        <button ref={closeButton} type="button" className="btn-ui primary" onClick={onDismiss}>\n'));
  const css = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.wt-remove {\n  clip-path: inset(50%);\n  pointer-events: none;\n}\n'));
  assert.ok(css.includes('.worktree-line.selected .wt-remove {\n  clip-path: none;\n  pointer-events: auto;\n}\n'));
  assert.doesNotMatch(css.slice(css.indexOf('.wt-remove {'), css.indexOf('.act-mark {')), /visibility/);
});

test('a committed font name sends only the font, and Reset to defaults sends every default', () => {
  const sent: PreferencesPatch[] = [];
  const elements = sheetElements({ ...DEFAULT_PREFERENCES, terminalFontSize: 20 }, (patch) => sent.push(patch));
  const fontField = elements.find((element) => typeof element.props.onCommit === 'function');
  (fontField!.props.onCommit as (family: string) => void)('JetBrains Mono');
  const reset = elements.find((element) => typeof element.props.onReset === 'function');
  (reset!.props.onReset as () => void)();
  assert.deepEqual(sent, [
    { terminalFontFamily: 'JetBrains Mono' },
    { theme: 'system', terminalFontFamily: 'SF Mono', terminalFontSize: 13, terminalScrollback: 5000, terminalScreenReader: false, checkForUpdates: true, noticeSound: true, editor: 'none' },
  ]);
});

test('the font field commits on Enter and on leaving the field, and passes a saved name to the sheet', () => {
  const sheet = readFileSync(new URL('../src/renderer/components/PreferencesSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /<form className="field" onSubmit=\{commitOnEnter\}>/);
  assert.match(sheet, /\n        onBlur=\{commit\}\n/);
  assert.match(sheet, /const commitOnEnter = \(event: FormEvent\) => \{\n    event\.preventDefault\(\);\n    commit\(\);\n  \};/);
  assert.match(sheet, /if \(decision\.kind === 'save'\) onCommit\(decision\.family\);/);
});

test('the app opens the sheet on the open-preferences command and sends each change to main', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const requestedSheet = sheetRequestedBy\(command\);/);
  assert.match(app, /else if \(requestedSheet === 'preferences'\) setPreferencesRequested\(true\);/);
  assert.match(app, /const showPreferencesSheet = preferencesSheetOpen\(\{\n    requested: preferencesRequested,/);
  assert.match(
    app,
    /\{showPreferencesSheet && \(\n        <PreferencesSheet\n          preferences=\{preferences\}\n          binaries=\{snapshot\?\.binaries \?\? \[\]\}\n          claudeChoice=\{snapshot\?\.claudeChoice \?\? NO_CLAUDE_CHOICE\}\n          onChooseClaude=\{\(\) => api\.chooseClaude\(\)\}\n          onClearClaudeChoice=\{\(\) => api\.clearClaudeChoice\(\)\}\n          onChange=\{\(patch\) => void api\.setPreferences\(patch\)\}\n          onDismiss=\{\(\) => setPreferencesRequested\(false\)\}\n          update=\{updateView\}\n          runningSessions=\{runningSessions\}\n          installFailure=\{installFailure\}\n          onCheckNow=\{\(\) => void api\.updateCheck\(\)\}\n          onRestartToUpdate=\{restartToUpdate\}\n          onDismissInstallFailure=\{dismissInstallFailure\}\n          loginShell=\{snapshot\?\.loginShell \?\? null\}\n          dataDirs=\{snapshot\?\.dataDirs \?\? \[\]\}\n          metrics=\{metrics\}\n        \/>/,
  );
});

test('the Updates section shows the running version, the status, the automatic checkbox and Check Now', () => {
  const html = renderSheet({ ...DEFAULT_PREFERENCES, checkForUpdates: false });
  assert.match(html, /<h2 class="sheet-section">Updates<\/h2>/);
  assert.match(html, /<input type="checkbox"\/?>\s*<span>Check for updates automatically<\/span>/);
  assert.match(html, /<p class="sheet-text">binnacle 0\.1\.0<\/p>/);
  assert.match(html, /<p class="sheet-text" role="status">Not checked yet\.<\/p>/);
  assert.match(html, /<button type="button" class="btn-ui">Check Now<\/button>/);
  assert.doesNotMatch(html, /Restart to Update/);
  assert.match(renderSheet(DEFAULT_PREFERENCES), /<input type="checkbox" checked=""/);
});

test('Check Now is disabled while updates are off, checking, downloading or ready, and enabled when idle or failed', () => {
  const disabled = /<button type="button" class="btn-ui" disabled="">Check Now</;
  const states: Array<[UpdateState, boolean]> = [
    [{ phase: 'off', reason: 'no_release_key' }, true],
    [{ phase: 'checking' }, true],
    [{ phase: 'downloading', version: '0.2.0', receivedBytes: 1, totalBytes: 2 }, true],
    [{ phase: 'ready', version: '0.2.0', notes: '' }, true],
    [IDLE, false],
    [{ phase: 'failed', step: 'check', reason: 'network: offline' }, false],
  ];
  for (const [state, isDisabled] of states) assert.equal(disabled.test(renderSheet(DEFAULT_PREFERENCES, updateView(state))), isDisabled, state.phase);
});

test('a ready update offers Restart to Update with the running sessions it stops, and its notes are plain text only', () => {
  const notes = 'Fixes **bold** and [a link](https://evil.example)\n<a href="https://evil.example">click</a><script>alert(1)</script><img src=x onerror=alert(1)>';
  const html = renderSheet(DEFAULT_PREFERENCES, updateView({ phase: 'ready', version: '0.2.0', notes }), 2);
  assert.match(html, /<button type="button" class="btn-ui primary">Restart to Update<\/button>/);
  assert.match(html, /<p class="sheet-text">2 running sessions will stop\.<\/p>/);
  assert.match(html, /<p class="update-notes">Fixes \*\*bold\*\* and \[a link\]\(https:\/\/evil\.example\)\n&lt;a href=&quot;https:\/\/evil\.example&quot;&gt;click&lt;\/a&gt;&lt;script&gt;/);
  assert.doesNotMatch(html, /<a |<script|<img|<strong|<em/);
  assert.doesNotMatch(renderSheet(DEFAULT_PREFERENCES, updateView({ phase: 'ready', version: '0.2.0', notes }), 0), /will stop/);
});

test('the checkbox sends only the automatic-check preference, and the buttons ask main for a check or an install', () => {
  const sent: PreferencesPatch[] = [];
  const asked: string[] = [];
  const elements = elementsIn(
    PreferencesSheet({
      preferences: DEFAULT_PREFERENCES,
      binaries: BINARIES, claudeChoice: { saved: null, atStart: null }, onChooseClaude: async () => ({ status: 'cancelled' as const }), onClearClaudeChoice: () => {},
      onChange: (patch: PreferencesPatch) => sent.push(patch),
      onDismiss: () => {},
      update: updateView({ phase: 'ready', version: '0.2.0', notes: '' }),
      runningSessions: 0,
      installFailure: null,
      onCheckNow: () => asked.push('check'),
      onRestartToUpdate: () => asked.push('install'),
      onDismissInstallFailure: () => asked.push('dismiss'),
    }),
  );
  const checkbox = checkboxLabelled(elements, 'Check for updates automatically');
  (checkbox.props.onChange as (event: unknown) => void)({ target: { checked: false } });
  assert.deepEqual(sent, [{ checkForUpdates: false }]);
  const section = elements.find((element) => typeof element.type === 'function' && 'onRestartToUpdate' in element.props);
  const rendered = elementsIn((section!.type as (props: unknown) => ReactElement)(section!.props));
  const button = (label: string) => rendered.find((element) => element.type === 'button' && element.props.children === label);
  (button('Restart to Update')!.props.onClick as () => void)();
  (button('Check Now')!.props.onClick as () => void)();
  assert.deepEqual(asked, ['install', 'check']);
});

test('an install that failed last time is shown under the status with Dismiss, whatever the update state is now', () => {
  const html = renderSheet(DEFAULT_PREFERENCES, updateView({ phase: 'idle', checkedAt: 2, foundNothing: false }, 'check_failed'), 0, 'check_failed');
  assert.match(html, /<p class="sheet-text" role="status">binnacle is up to date\.<\/p><p class="sheet-text">The update could not be installed: the downloaded version failed its check again at restart, so the installed app was left as it was\. <button type="button" class="link-btn">Dismiss<\/button><\/p>/);
  assert.doesNotMatch(renderSheet(DEFAULT_PREFERENCES), /Dismiss/);
  const dismissed: string[] = [];
  const elements = elementsIn(
    PreferencesSheet({
      preferences: DEFAULT_PREFERENCES,
      binaries: BINARIES, claudeChoice: { saved: null, atStart: null }, onChooseClaude: async () => ({ status: 'cancelled' as const }), onClearClaudeChoice: () => {},
      onChange: () => {},
      onDismiss: () => {},
      update: updateView(IDLE, 'still_running'),
      runningSessions: 0,
      installFailure: 'still_running',
      onCheckNow: () => {},
      onRestartToUpdate: () => {},
      onDismissInstallFailure: () => dismissed.push('dismiss'),
    }),
  );
  const section = elements.find((element) => typeof element.type === 'function' && 'onRestartToUpdate' in element.props);
  const rendered = elementsIn((section!.type as (props: unknown) => ReactElement)(section!.props));
  const dismiss = rendered.find((element) => element.type === 'button' && element.props.children === 'Dismiss');
  (dismiss!.props.onClick as () => void)();
  assert.deepEqual(dismissed, ['dismiss']);
});

test('the install failure shows in Settings and as a banner where the update-ready banner shows, and Dismiss in either asks main to clear it', async () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const installFailure = updateView\?\.installFailure \?\? null;\n\s+const dismissInstallFailure = \(\) => void api\.dismissInstallFailure\(\);/);
  assert.match(app, /<div ref=\{banners\} className="banners" role="status" \{\.\.\.holdBannerFocus\}>\n(?:\s+[^\n]*\n)*?\s+\{installFailure !== null && <InstallFailureBanner reason=\{installFailure\} onDismiss=\{dismissInstallFailure\} \/>\}\n\s+\{readyUpdate && \(/);
  assert.doesNotMatch(app, /installFailureDismissed/);
  const { InstallFailureBanner } = await importTsx<{ InstallFailureBanner: FunctionComponent<Record<string, unknown>> & ((props: Record<string, unknown>) => ReactElement) }>('src/renderer/components/InstallFailureBanner.tsx');
  const html = renderToStaticMarkup(createElement(InstallFailureBanner, { reason: 'check_failed', onDismiss: () => {} }));
  assert.equal(html, '<div class="global-banner notice-banner"><span>The update could not be installed: the downloaded version failed its check again at restart, so the installed app was left as it was.</span><button type="button" class="link-btn">Dismiss</button></div>');
  const dismissed: string[] = [];
  const banner = InstallFailureBanner({ reason: 'still_running', onDismiss: () => dismissed.push('dismiss') });
  const button = elementsIn(banner).find((element) => element.type === 'button');
  (button!.props.onClick as () => void)();
  assert.deepEqual(dismissed, ['dismiss']);
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.match(main, /startUpdateSchedule\(\{ check: \(\) => updates\.automaticCheck\(\),/);
  assert.match(main, /installRequested: \(\) => updates\.installRequested\(\),\n\s+writeFailure: \(reason\) => writeInstallFailure\(failureFile, reason, log\),/);
});

test('terminal screen reader support is an unchecked box beside the terminal settings that sends only its own field', () => {
  const html = renderSheet(DEFAULT_PREFERENCES);
  assert.match(html, /lines<\/option><\/select><\/label><label class="update-toggle"><input type="checkbox"\/><span>Terminal screen reader support<\/span><\/label><p class="sheet-text">Lets VoiceOver read the text of each terminal\. Applies to open terminals at once\.<\/p><\/div>/);
  assert.match(renderSheet({ ...DEFAULT_PREFERENCES, terminalScreenReader: true }), /<input type="checkbox" checked=""\/><span>Terminal screen reader support/);
  const sent: PreferencesPatch[] = [];
  const checkbox = checkboxLabelled(sheetElements(DEFAULT_PREFERENCES, (patch) => sent.push(patch)), 'Terminal screen reader support');
  (checkbox.props.onChange as (event: unknown) => void)({ target: { checked: true } });
  assert.deepEqual(sent, [{ terminalScreenReader: true }]);
  assert.equal(DEFAULT_PREFERENCES.terminalScreenReader, false);
  assert.equal(isPreferencesPatch({ terminalScreenReader: 'yes' }), false);
});

test('Settings has a switch for the sound of an in-app notice, on by default, and only a boolean is taken for it', () => {
  assert.match(renderSheet(DEFAULT_PREFERENCES), /<input type="checkbox" checked=""\/><span>Play a sound when a chat needs you while binnacle is in front/);
  assert.match(renderSheet({ ...DEFAULT_PREFERENCES, noticeSound: false }), /<input type="checkbox"\/><span>Play a sound when a chat needs you while binnacle is in front/);
  assert.equal(DEFAULT_PREFERENCES.noticeSound, true);
  const notes = renderSheet(DEFAULT_PREFERENCES);
  assert.match(notes, /<p class="sheet-text">Adds Open in &lt;editor&gt; beside Open in Terminal for the selected worktree\. The editor may run tasks and extensions the folder configures, outside binnacle and keel\.<\/p>/);
  assert.match(notes, /<p class="sheet-text">A chat in a tab you are not looking at shows a notice in the window when it finishes a turn or needs a decision, and plays the system alert sound\. An agent terminal shows the notice without the sound, because its waiting is estimated\. While binnacle is not in front, macOS shows the notification and decides its sound\.<\/p>/);
  const sent: PreferencesPatch[] = [];
  const checkbox = checkboxLabelled(sheetElements(DEFAULT_PREFERENCES, (patch) => sent.push(patch)), 'Play a sound when a chat needs you while binnacle is in front');
  (checkbox.props.onChange as (event: unknown) => void)({ target: { checked: false } });
  assert.deepEqual(sent, [{ noticeSound: false }]);
  assert.equal(isPreferencesPatch({ noticeSound: false }), true);
  assert.equal(isPreferencesPatch({ noticeSound: 'off' }), false);
});

test('the Terminal font field keeps its input, and so keyboard focus, when the saved font changes, and shows the new font with no rule error; Reset to defaults moves focus to Close first, so the last entry of the field is settled, then shows the default font in the field', () => {
  const sheet = readFileSync(new URL('../src/renderer/components/PreferencesSheet.tsx', import.meta.url), 'utf8');
  assert.ok(sheet.includes('        <FontFamilyField\n          ref={fontField}\n          family={preferences.terminalFontFamily}\n'));
  assert.ok(sheet.includes('  const [shownFamily, setShownFamily] = useState(family);\n'));
  assert.ok(sheet.includes('  const showSaved = (saved: string) => {\n    setShownFamily(saved);\n    setDraft(saved);\n    setRejected(false);\n  };\n  if (shownFamily !== family) showSaved(family);\n  useImperativeHandle(ref, () => ({ showSaved }));\n'));
});

test('a rejected font name comes with a button that puts the saved font back in the field and keeps keyboard focus there, since the button then goes away', () => {
  const sheet = readFileSync(new URL('../src/renderer/components/PreferencesSheet.tsx', import.meta.url), 'utf8');
  assert.ok(sheet.includes('  const showSavedAgain = () => {\n    input.current?.focus();\n    showSaved(family);\n  };\n'));
  assert.ok(sheet.includes('      {rejected && (\n        <button type="button" className="link-btn" onClick={showSavedAgain}>\n          {savedFontButtonLabel(family)}\n        </button>\n      )}\n'));
  assert.ok(sheet.includes('      <input\n        ref={input}\n'));
});

test('Reset to defaults asks once more on its own button: the first press only changes the label, the second resets, and leaving the button drops the question', async () => {
  const { RESET_CONFIRM_LABEL, RESET_LABEL, resetLabel, resetPress } = await import('../src/renderer/state/preferencesSheet.ts');
  assert.deepEqual(resetPress(false), { armed: true, resets: false });
  assert.deepEqual(resetPress(true), { armed: false, resets: true });
  assert.equal(resetLabel(false), 'Reset to defaults');
  assert.equal(resetLabel(true), 'Reset every setting?');
  assert.equal(RESET_LABEL, 'Reset to defaults');
  assert.equal(RESET_CONFIRM_LABEL, 'Reset every setting?');
  assert.match(renderSheet({ ...DEFAULT_PREFERENCES, terminalFontSize: 14 }), /<button type="button" class="btn-ui">Reset to defaults<\/button>/);
  const sheet = readFileSync(new URL('../src/renderer/components/PreferencesSheet.tsx', import.meta.url), 'utf8');
  assert.ok(sheet.includes('  const press = () => {\n    const pressed = resetPress(armed);\n    setArmed(pressed.armed);\n    if (pressed.resets) onReset();\n  };\n'));
  assert.ok(sheet.includes('    <button type="button" className="btn-ui" disabled={disabled} onBlur={() => setArmed(false)} onClick={press}>\n      {resetLabel(armed)}\n    </button>\n'));
});
