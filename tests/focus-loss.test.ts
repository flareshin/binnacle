import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { closedWithFocusLost, gateFocusAfterLoss, gateRegionsDrawn, leftWithFocus, overlayClosesOn, overlayJustOpened, panelTabSwitchedUnderFocus } from '../src/renderer/state/focusLoss.ts';

const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');

test('the right panel is drawn as a column, or as a rail with or without the panel over the session area', () => {
  assert.deepEqual(gateRegionsDrawn(true, true), ['column-panel']);
  assert.deepEqual(gateRegionsDrawn(false, true), ['rail', 'overlay-panel']);
  assert.deepEqual(gateRegionsDrawn(false, false), ['rail']);
});

test('focus that sat in the panel when it closed goes to the rail toggle, focus on the rail toggle when the panel takes its column goes to the shown tab, and a panel redrawn in the other place keeps focus on its tab', () => {
  assert.equal(leftWithFocus(['rail'], 'column-panel', true), true);
  assert.equal(leftWithFocus(['rail'], 'overlay-panel', true), true);
  assert.equal(gateFocusAfterLoss(['rail']), 'rail-toggle');
  assert.equal(leftWithFocus(['column-panel'], 'rail', true), true);
  assert.equal(gateFocusAfterLoss(['column-panel']), 'panel-tab');
  assert.equal(leftWithFocus(['rail', 'overlay-panel'], 'column-panel', true), true);
  assert.equal(gateFocusAfterLoss(['rail', 'overlay-panel']), 'panel-tab');
});

test('focus is moved only when the region that held it is gone and nothing else took it', () => {
  assert.equal(leftWithFocus(['rail', 'overlay-panel'], 'rail', true), false);
  assert.equal(leftWithFocus(['rail'], 'column-panel', false), false);
  assert.equal(leftWithFocus(['rail'], null, true), false);
});

test('App records which part of the right panel holds focus and hands it on after that part is gone', () => {
  assert.ok(app.includes("    const drawn = gateRegionsDrawn(gateInColumn, gateExpanded);\n    if (!leftWithFocus(drawn, heldGateRegion.current, document.activeElement === document.body)) return;\n    heldGateRegion.current = null;\n    if (gateFocusAfterLoss(drawn) === 'rail-toggle') (overlayOpener.current?.isConnected ? overlayOpener.current : railToggle.current)?.focus();\n    else document.getElementById(panelTabId(panelTab))?.focus();\n  }, [gateInColumn, gateExpanded, panelTab]);\n"));
  assert.ok(app.includes('    onFocus: () => {\n      heldGateRegion.current = region;\n    },\n    onBlur: (event: FocusEvent<HTMLElement>) => {\n      if (event.currentTarget.isConnected) heldGateRegion.current = null;\n    },\n'));
  assert.ok(app.includes("toggleRef={railToggle} {...holdFocusIn('rail')} onToggle="));
  const tabs = readFileSync(new URL('../src/renderer/components/PanelTabs.tsx', import.meta.url), 'utf8');
  assert.ok(tabs.includes('<aside className="gate-panel" aria-label={TAB_LABELS[active]} onFocus={onFocus} onBlur={onBlur}>'));
  const rails = readFileSync(new URL('../src/renderer/components/Rails.tsx', import.meta.url), 'utf8');
  assert.ok(rails.includes('<aside className="gate-rail" aria-label="Gate" onFocus={onFocus} onBlur={onBlur}>\n      <button type="button" className="rail-toggle" ref={toggleRef} '));
});

test('Escape inside the panel drawn over the session area closes it, except while a field in it still holds typed text', () => {
  assert.equal(overlayClosesOn('Escape', null), true);
  assert.equal(overlayClosesOn('Escape', ''), true);
  assert.equal(overlayClosesOn('Escape', 'log'), false);
  assert.equal(overlayClosesOn('Enter', null), false);
  assert.ok(app.includes('    if (!overlayClosesOn(event.key, event.target instanceof HTMLInputElement ? event.target.value : null)) return;\n    event.preventDefault();\n    setGateExpanded(false);\n'));
  assert.ok(app.includes('        {!gateInColumn && gateExpanded && (\n          <div className="gate-overlay" onKeyDown={closeOverlayOnEscape}>\n            {gatePanel}\n'));
  const detail = readFileSync(new URL('../src/renderer/components/ArtifactsPanel.tsx', import.meta.url), 'utf8');
  assert.ok(detail.includes("    if (event.key !== 'Escape') return;\n    event.preventDefault();\n    event.stopPropagation();\n    onBack();\n"));
  const picture = readFileSync(new URL('../src/renderer/components/ArtifactPicture.tsx', import.meta.url), 'utf8');
  assert.ok(picture.includes("  if (event.key === 'Escape') event.stopPropagation();\n"));
});

test('a tab shown by a shortcut while focus sat in the old tab\'s content takes focus; focus elsewhere, or on the rail, is left alone', () => {
  assert.equal(panelTabSwitchedUnderFocus('column-panel', true), true);
  assert.equal(panelTabSwitchedUnderFocus('overlay-panel', true), true);
  assert.equal(panelTabSwitchedUnderFocus('column-panel', false), false);
  assert.equal(panelTabSwitchedUnderFocus('rail', true), false);
  assert.equal(panelTabSwitchedUnderFocus(null, true), false);
  assert.ok(app.includes('    if (panelTabSwitchedUnderFocus(heldGateRegion.current, document.activeElement === document.body)) document.getElementById(panelTabId(panelTab))?.focus();\n  }, [panelTab]);\n'));
});

test('the panel opened over the session area from anywhere but its rail toggle takes focus on the shown tab and gives it back to where it was when it closes', () => {
  assert.equal(overlayJustOpened(false, true, false), true);
  assert.equal(overlayJustOpened(true, true, false), false);
  assert.equal(overlayJustOpened(false, true, true), false);
  assert.equal(overlayJustOpened(false, false, false), false);
  assert.ok(app.includes("    const opened = overlayJustOpened(gateWasExpanded.current, gateExpanded, gateInColumn);\n    gateWasExpanded.current = gateExpanded;\n    if (!gateRegionsDrawn(gateInColumn, gateExpanded).includes('overlay-panel')) overlayOpener.current = null;\n    if (!opened) return;\n    const focused = document.activeElement;\n    const fromToggle = focused === railToggle.current;\n    overlayOpener.current = !fromToggle && focused instanceof HTMLElement && focused !== document.body ? focused : null;\n    if (!fromToggle) document.getElementById(panelTabId(panelTab))?.focus();\n  }, [gateInColumn, gateExpanded, panelTab]);\n"));
  assert.equal(gateRegionsDrawn(true, true).includes('overlay-panel'), false);
  assert.equal(gateRegionsDrawn(false, false).includes('overlay-panel'), false);
  assert.equal(gateRegionsDrawn(false, true).includes('overlay-panel'), true);
  assert.ok(app.indexOf('const opened = overlayJustOpened(') > app.indexOf("if (gateFocusAfterLoss(drawn) === 'rail-toggle')"));
});

test('a sheet that closes with nowhere to return focus to hands it to the selected worktree\'s row, unless a request is already waiting', async () => {
  assert.equal(closedWithFocusLost(true, false, true), true);
  assert.equal(closedWithFocusLost(true, false, false), false);
  assert.equal(closedWithFocusLost(true, true, true), false);
  assert.equal(closedWithFocusLost(false, false, true), false);
  const { ADD_PROJECT_FOCUS, selectionFocusRequest } = await import('../src/renderer/state/viewModel.ts');
  const worktree = (id: string, path: string) => ({ id, path, branch: 'main', head: 'abc1234', isMain: path === '/repo', detached: false });
  const project = { id: 'p1', name: 'repo', root: '/repo', worktrees: [worktree('w1', '/repo'), worktree('w2', '/repo-feat')] };
  const projects = [project] as unknown as Parameters<typeof selectionFocusRequest>[0];
  assert.deepEqual(selectionFocusRequest(projects, 'w2', []), { worktreeId: 'w2', archived: false });
  assert.deepEqual(selectionFocusRequest(projects, 'w2', ['/repo-feat']), { worktreeId: 'w2', archived: true });
  assert.equal(selectionFocusRequest(projects, 'gone', []), null);
  assert.equal(selectionFocusRequest(projects, null, []), null);
  assert.equal(selectionFocusRequest([], null, []), ADD_PROJECT_FOCUS);
  assert.ok(app.includes('  const sheetShown = Object.values(openOverlays).some(Boolean);\n  const sheetWasShown = useRef(sheetShown);\n  const focusSelectedRow = useEffectEvent(() => setSidebarFocusRequest((pending) => pending ?? selectionFocusRequest(projects, selectedWorktreeId, archivedPaths)));\n  useEffect(() => {\n    const lost = closedWithFocusLost(sheetWasShown.current, sheetShown, document.activeElement === document.body);\n    sheetWasShown.current = sheetShown;\n    if (lost) focusSelectedRow();\n  }, [sheetShown]);\n'));
});

test('the diff drawer collapsed with focus inside its body puts focus on its toggle', () => {
  const drawer = readFileSync(new URL('../src/renderer/components/DiffDrawer.tsx', import.meta.url), 'utf8');
  assert.ok(drawer.includes("    if (!leftWithFocus(bodyShown ? [DRAWER_BODY] : [], heldBody.current, document.activeElement === document.body)) return;\n    heldBody.current = null;\n    drawerRef.current?.querySelector<HTMLElement>('.diff-toggle')?.focus();\n  }, [bodyShown]);\n"));
  assert.ok(drawer.includes('      onFocus={() => {\n        heldBody.current = DRAWER_BODY;\n      }}\n      onBlur={(event) => {\n        if (event.currentTarget.isConnected) heldBody.current = null;\n      }}\n'));
  assert.equal(leftWithFocus([], 'drawer-body', true), true);
  assert.equal(leftWithFocus(['drawer-body'], 'drawer-body', true), false);
});
