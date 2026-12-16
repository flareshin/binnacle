import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bannerFocusAfterLoss, closedWithFocusLost, focusFirstTaking, gateFocusAfterLoss, gateRegionsDrawn, leftWithFocus, overlayClosesOn, overlayClosesUnderFocus, overlayJustOpened, overlayOpenerAmong, overlayTakesEscape, panelFocusPlace, panelTabSwitchedUnderFocus, shownTabTakesFocus } from '../src/renderer/state/focusLoss.ts';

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
  assert.ok(app.includes("    const drawn = gateRegionsDrawn(gateInColumn, gateExpanded);\n    if (!leftWithFocus(drawn, heldGateRegion.current, document.activeElement === document.body)) return;\n    heldGateRegion.current = null;\n    if (gateFocusAfterLoss(drawn) === 'rail-toggle') focusFirstTaking([overlayOpener.current, railToggle.current], document);\n    else document.getElementById(panelTabId(panelTab))?.focus();\n  }, [gateInColumn, gateExpanded, panelTab]);\n"));
  assert.ok(app.includes('    onFocus: () => {\n      heldGateRegion.current = region;\n    },\n    onBlur: (event: FocusEvent<HTMLElement>) => {\n      if (event.currentTarget.isConnected) heldGateRegion.current = null;\n    },\n'));
  assert.ok(app.includes("toggleRef={railToggle} {...holdFocusIn('rail')} onToggle="));
  const tabs = readFileSync(new URL('../src/renderer/components/PanelTabs.tsx', import.meta.url), 'utf8');
  assert.ok(tabs.includes('<aside ref={panelRef} className="gate-panel" aria-label={TAB_LABELS[active]} onFocus={onFocus} onBlur={onBlur}>'));
  const rails = readFileSync(new URL('../src/renderer/components/Rails.tsx', import.meta.url), 'utf8');
  assert.ok(rails.includes('<aside className="gate-rail" aria-label="Gate" onFocus={onFocus} onBlur={onBlur}>\n      <button type="button" className="rail-toggle" ref={toggleRef} '));
});

test('Escape inside the panel drawn over the session area closes it, except while a field in it still holds typed text', () => {
  assert.equal(overlayClosesOn('Escape', null), true);
  assert.equal(overlayClosesOn('Escape', ''), true);
  assert.equal(overlayClosesOn('Escape', 'log'), false);
  assert.equal(overlayClosesOn('Enter', null), false);
  assert.ok(app.includes('    if (openPopoverTakesEscape(document)) return;\n    if (!overlayClosesOn(event.key, event.target instanceof HTMLInputElement ? event.target.value : null)) return;\n    event.preventDefault();\n    setGateExpanded(false);\n'));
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
  assert.ok(app.includes("    const opened = overlayJustOpened(gateWasExpanded.current, gateExpanded, gateInColumn);\n    gateWasExpanded.current = gateExpanded;\n    if (!gateRegionsDrawn(gateInColumn, gateExpanded).includes('overlay-panel')) overlayOpener.current = null;\n    if (!opened) return;\n    const focused = document.activeElement;\n    const fromToggle = focused === railToggle.current;\n    overlayOpener.current = overlayOpenerAmong(focused instanceof HTMLElement ? focused : null, document.body, railToggle.current);\n    if (!fromToggle) document.getElementById(panelTabId(panelTab))?.focus();\n  }, [gateInColumn, gateExpanded, panelTab]);\n"));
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

test('Show Gate, Delivery or Artifacts moves focus to the shown tab from another panel tab, and from outside the panel while it is drawn over the session area; a notice that switches the tab does not', () => {
  const element = (id: string, ancestors: string[]) => ({ id, closest: (selector: string) => (ancestors.includes(selector) ? {} : null) }) as unknown as Element;
  assert.equal(panelFocusPlace(element('panel-tab-gate', ['.panel-tab', '.gate-panel']), 'panel-tab-gate'), 'shown-tab');
  assert.equal(panelFocusPlace(element('panel-tab-delivery', ['.panel-tab', '.gate-panel']), 'panel-tab-gate'), 'other-tab');
  assert.equal(panelFocusPlace(element('', ['.gate-panel']), 'panel-tab-gate'), 'in-panel');
  assert.equal(panelFocusPlace(element('', []), 'panel-tab-gate'), 'outside');
  assert.equal(panelFocusPlace(null, 'panel-tab-gate'), 'outside');

  assert.equal(shownTabTakesFocus('other-tab', ['column-panel']), true);
  assert.equal(shownTabTakesFocus('other-tab', ['rail', 'overlay-panel']), true);
  assert.equal(shownTabTakesFocus('outside', ['rail', 'overlay-panel']), true);
  assert.equal(shownTabTakesFocus('outside', ['column-panel']), false);
  assert.equal(shownTabTakesFocus('outside', ['rail']), false);
  assert.equal(shownTabTakesFocus('in-panel', ['rail', 'overlay-panel']), false);
  assert.equal(shownTabTakesFocus('shown-tab', ['rail', 'overlay-panel']), false);

  assert.ok(app.includes('    setPanelTab(requestedPanelTab);\n    setGateExpanded(true);\n    setPanelShowSignal((count) => count + 1);\n'));
  assert.ok(app.includes("showPanel('progress')"));
  assert.ok(app.includes("if (requestedPanelTab !== null) showPanel(requestedPanelTab)"));
  assert.equal(app.split('setPanelShowSignal(').length, 2);
  assert.ok(app.includes("    const place = panelFocusPlace(focused, panelTabId(panelTab));\n    if (!shownTabTakesFocus(place, gateRegionsDrawn(gateInColumn, gateExpanded))) return;\n    if (place === 'outside') overlayOpener.current = overlayOpenerAmong(focused instanceof HTMLElement ? focused : null, document.body, railToggle.current);\n    document.getElementById(panelTabId(panelTab))?.focus();\n"));
  assert.ok(app.includes('  useEffect(() => {\n    if (panelShowSignal > 0) focusShownTabOnCommand();\n  }, [panelShowSignal]);\n'));
  assert.ok(app.indexOf('if (panelShowSignal > 0) focusShownTabOnCommand();') > app.indexOf('const opened = overlayJustOpened('));

  const [body, railToggle, terminal] = [{ name: 'body' }, { name: 'rail toggle' }, { name: 'terminal' }];
  assert.equal(overlayOpenerAmong(terminal, body, railToggle), terminal);
  assert.equal(overlayOpenerAmong(body, body, railToggle), null);
  assert.equal(overlayOpenerAmong(railToggle, body, railToggle), null);
  assert.equal(overlayOpenerAmong(null, body, railToggle), null);
  assert.equal(app.split('overlayOpener.current = overlayOpenerAmong(focused instanceof HTMLElement ? focused : null, document.body, railToggle.current);').length, 3);
});

test('App records the key of the sidebar or rail button that holds focus and asks for it again once the other of the two is drawn with focus on the page body', () => {
  assert.ok(app.includes("  const sidebarRegion: SidebarRegion = mode === 'compact' ? 'sidebar-rail' : 'sidebar';\n"));
  assert.ok(app.includes("      heldSidebar.current = { region: sidebarRegion, key: heldSidebarKey(event.target) };\n"));
  assert.ok(app.includes('      if (event.currentTarget.isConnected) heldSidebar.current = null;\n'));
  assert.ok(app.includes('    if (held === null || !leftWithFocus([sidebarRegion], held.region, document.activeElement === document.body)) return;\n    heldSidebar.current = null;\n    setSidebarFocusRequest((pending) => pending ?? carriedFocusRequest(held.key, projects, selectedWorktreeId, archivedPaths));\n'));
  assert.ok(app.includes('  useEffect(() => carrySidebarFocus(), [sidebarRegion]);\n'));
  assert.equal(app.split('            onFocused={clearSidebarFocusRequest}\n            {...holdSidebarFocus}\n').length, 3);
  assert.equal(leftWithFocus(['sidebar-rail'], 'sidebar', true), true);
  assert.equal(leftWithFocus(['sidebar'], 'sidebar-rail', true), true);
  assert.equal(leftWithFocus(['sidebar'], 'sidebar', true), false);
  assert.equal(leftWithFocus(['sidebar-rail'], 'sidebar', false), false);
});

test('a button beside a sidebar row is held under its row, a project button under the project toggle, and a button outside both under no key', async () => {
  const { heldSidebarKey } = await import('../src/renderer/state/viewModel.ts');
  const inside = (found: Record<string, { dataset: Record<string, string> }>) => ({ closest: (selector: string) => found[selector] ?? null }) as unknown as Element;
  assert.equal(heldSidebarKey(inside({ '[data-focus-key]': { dataset: { focusKey: 'worktree:w3' } }, '[data-focus-row]': { dataset: { focusRow: 'worktree:w9' } } })), 'worktree:w3');
  assert.equal(heldSidebarKey(inside({ '[data-focus-row]': { dataset: { focusRow: 'worktree:w5' } } })), 'worktree:w5');
  assert.equal(heldSidebarKey(inside({ '[data-focus-row]': { dataset: { focusRow: 'project-toggle:p1' } } })), 'project-toggle:p1');
  assert.equal(heldSidebarKey(inside({})), null);
});

test('focus on a banner button whose banner left goes to the next banner button, or to the selected worktree row when no banner button is drawn', () => {
  assert.equal(bannerFocusAfterLoss(true, true, true), 'next-banner');
  assert.equal(bannerFocusAfterLoss(true, true, false), 'selected-row');
  assert.equal(bannerFocusAfterLoss(false, true, true), null);
  assert.equal(bannerFocusAfterLoss(true, false, false), null);
  assert.ok(app.includes('      <div ref={banners} className="banners" role="status" {...holdBannerFocus}>\n'));
  assert.ok(app.includes('    onFocus: () => {\n      heldBanner.current = true;\n    },\n    onBlur: (event: FocusEvent<HTMLElement>) => {\n      if (event.target.isConnected) heldBanner.current = false;\n    },\n'));
  assert.ok(app.includes("    const nextButton = banners.current?.querySelector<HTMLElement>('button') ?? null;\n    const target = bannerFocusAfterLoss(heldBanner.current, document.activeElement === document.body, nextButton !== null);\n    if (target === null) return;\n    heldBanner.current = false;\n    if (target === 'next-banner') nextButton?.focus();\n    else focusSelectedRow();\n"));
  assert.ok(app.includes('  useEffect(() => refocusAfterBannerLeft(), [installFailure, readyUpdate, nothingNeedsYouShown, noticeBanners, railErrors.length]);\n'));
});

test('while the panel is drawn over the session area, Escape pressed outside it closes it unless a sheet, a dialog, a tooltip or another handler takes the key, and focus that moves into the session area closes it', () => {
  assert.equal(overlayTakesEscape(['rail', 'overlay-panel'], false), true);
  assert.equal(overlayTakesEscape(['rail', 'overlay-panel'], true), false);
  assert.equal(overlayTakesEscape(['rail'], false), false);
  assert.equal(overlayTakesEscape(['column-panel'], false), false);
  assert.equal(overlayClosesUnderFocus(['rail', 'overlay-panel']), true);
  assert.equal(overlayClosesUnderFocus(['column-panel']), false);
  assert.equal(overlayClosesUnderFocus(['rail']), false);
  assert.ok(app.includes("    const claimedElsewhere = event.defaultPrevented || event.isComposing || sheetShown || modalDialogOpen(document) || openPopoverTakesEscape(document);\n    if (!overlayTakesEscape(gateRegionsDrawn(gateInColumn, gateExpanded), claimedElsewhere)) return;\n    if (overlayClosesOn(event.key, event.target instanceof HTMLInputElement ? event.target.value : null)) setGateExpanded(false);\n"));
  assert.ok(app.includes("    const onKeyDown = (event: globalThis.KeyboardEvent) => closeOverlayOnEscapeOutsideIt(event);\n    window.addEventListener('keydown', onKeyDown);\n    return () => window.removeEventListener('keydown', onKeyDown);\n"));
  assert.ok(app.includes('    if (overlayClosesUnderFocus(gateRegionsDrawn(gateInColumn, gateExpanded))) setGateExpanded(false);\n'));
  assert.ok(app.includes('        <main className="center-pane" onFocus={closeOverlayUnderFocus}>\n'));
});

test('focus handed back after the overlay closes goes to the first candidate that takes it: an opener that is gone or hidden (its tab is no longer selected) is passed over for the rail toggle', () => {
  const page: { activeElement: unknown } = { activeElement: 'body' };
  const calls: string[] = [];
  const element = (name: string, isConnected: boolean, takesFocus: boolean) => {
    const made = { isConnected, focus: () => { calls.push(name); if (takesFocus) page.activeElement = made; } };
    return made;
  };
  const toggle = element('toggle', true, true);
  const opener = element('opener', true, true);
  focusFirstTaking([opener, toggle], page);
  assert.equal(page.activeElement, opener);
  assert.deepEqual(calls, ['opener']);

  calls.length = 0;
  page.activeElement = 'body';
  focusFirstTaking([element('hidden opener', true, false), toggle], page);
  assert.equal(page.activeElement, toggle);
  assert.deepEqual(calls, ['hidden opener', 'toggle']);

  calls.length = 0;
  page.activeElement = 'body';
  focusFirstTaking([element('removed opener', false, true), null, toggle], page);
  assert.equal(page.activeElement, toggle);
  assert.deepEqual(calls, ['toggle']);
});

test('selecting another worktree (a row, the rail, Next or Previous Worktree, the palette) or a created worktree asks for focus on the row now selected, an archived row included, and the opener of the overlay is forgotten once the selected tab or worktree changes', async () => {
  const { movedSelectionFocusRequest, sidebarFocusKeys } = await import('../src/renderer/state/viewModel.ts');
  const worktree = (id: string, path: string) => ({ id, path, branch: 'main', head: 'abc1234', isMain: path === '/repo', detached: false });
  const projects = [{ id: 'p1', name: 'repo', root: '/repo', worktrees: [worktree('w1', '/repo'), worktree('w2', '/repo-feat')] }] as unknown as Parameters<typeof movedSelectionFocusRequest>[2];
  assert.deepEqual(movedSelectionFocusRequest('w2', 'w1', projects, []), { worktreeId: 'w2', archived: false, carried: true });
  assert.deepEqual(movedSelectionFocusRequest('w2', null, projects, ['/repo-feat']), { worktreeId: 'w2', archived: true, carried: true });
  assert.deepEqual(sidebarFocusKeys(movedSelectionFocusRequest('w2', 'w1', projects, ['/repo-feat']), projects, ['/repo-feat']), ['worktree:w2', 'archived-toggle:p1', 'worktree:w1', 'project-toggle:p1']);
  assert.deepEqual(sidebarFocusKeys({ worktreeId: 'w2', archived: true }, projects, ['/repo-feat']), ['archived-toggle:p1', 'worktree:w1', 'project-toggle:p1']);
  assert.equal(movedSelectionFocusRequest('w2', 'w1', [], []), null);
  assert.equal(movedSelectionFocusRequest('w2', 'w2', projects, []), null);
  assert.equal(movedSelectionFocusRequest('gone', 'w1', projects, []), null);
  assert.ok(!app.includes("if (action.kind === 'session') setSidebarFocusRequest"), 'a palette entry for a tab puts focus in that tab, not on its worktree row');
  assert.ok(app.includes('      setSidebarFocusRequest((pending) => pending ?? movedSelectionFocusRequest(worktreeId, selectedWorktreeId, projects, snapshot?.archivedWorktrees ?? NO_ARCHIVED_PATHS));\n    },\n    [sessions, selectedWorktreeId, projects, snapshot],\n'));
  assert.ok(app.includes("      selectWorktree(created.id);\n      if (firstMessage.trim() === '') return setSidebarFocusRequest({ worktreeId: created.id, archived: false });\n"));
  assert.ok(app.includes('  useEffect(() => {\n    overlayOpener.current = null;\n  }, [activeSessionId, selectedWorktreeId]);\n'));
});

test('a worktree row offers Archive only to a listed git worktree with no tab, Unarchive to an archived one, Remove to any listed git worktree', async () => {
  const { worktreeRowActions } = await import('../src/renderer/state/viewModel.ts');
  assert.deepEqual(worktreeRowActions(false, false, false, 0), { archive: true, archiveHeldByTabs: false, unarchive: false, remove: true });
  assert.deepEqual(worktreeRowActions(false, false, false, 1), { archive: false, archiveHeldByTabs: true, unarchive: false, remove: true });
  assert.deepEqual(worktreeRowActions(false, false, true, 0), { archive: false, archiveHeldByTabs: false, unarchive: true, remove: true });
  assert.deepEqual(worktreeRowActions(true, false, false, 0), { archive: false, archiveHeldByTabs: false, unarchive: false, remove: false });
  assert.deepEqual(worktreeRowActions(false, true, false, 0), { archive: false, archiveHeldByTabs: false, unarchive: false, remove: false });
  assert.deepEqual(worktreeRowActions(false, false, true, 2), { archive: false, archiveHeldByTabs: false, unarchive: true, remove: true });
  assert.deepEqual(worktreeRowActions(true, false, false, 2), { archive: false, archiveHeldByTabs: false, unarchive: false, remove: false });
});

test('a worktree is found with its project by id; an id that is not listed, or none, finds nothing', async () => {
  const { ownedWorktree } = await import('../src/renderer/state/viewModel.ts');
  const main = { id: 'w1', path: '/repo', branch: 'main', head: 'a' };
  const side = { id: 'w2', path: '/repo-side', branch: 'side', head: 'b' };
  const other = { id: 'w3', path: '/other', branch: 'main', head: 'c' };
  const projects = [{ id: 'p1', name: 'repo', root: '/repo', problem: null, worktrees: [main, side] }, { id: 'p2', name: 'other', root: '/other', problem: null, worktrees: [other] }];
  assert.deepEqual(ownedWorktree(projects, 'w2'), { project: projects[0], worktree: side });
  assert.deepEqual(ownedWorktree(projects, 'w3'), { project: projects[1], worktree: other });
  assert.equal(ownedWorktree(projects, 'gone'), undefined);
  assert.equal(ownedWorktree(projects, null), undefined);
});

test('Remove Worktree asks for the sheet of the selected worktree only where git owns it, Remove Project for the sheet of the focused project row or else of the selection\'s project, and neither with nothing to act on', async () => {
  const { removalSheetFor } = await import('../src/renderer/state/viewModel.ts');
  const { worktreeRemovable } = await import('../src/shared/worktreeFolder.ts');
  assert.deepEqual([worktreeRemovable(false, false), worktreeRemovable(true, false), worktreeRemovable(false, true), worktreeRemovable(true, true)], [true, false, false, false]);
  const main = { id: 'w1', path: '/repo', branch: 'main', head: 'a' };
  const side = { id: 'w2', path: '/repo-side', branch: 'side', head: 'b' };
  const unlisted = { id: 'w3', path: '/repo-gone', branch: 'gone', head: 'c', unlisted: true as const };
  const projects = [{ id: 'p1', name: 'repo', root: '/repo', problem: null, worktrees: [main, side, unlisted] }];
  const broken = { id: 'p2', name: 'moved', root: '/moved', problem: 'The folder is not there', worktrees: [] };
  const withBroken = [...projects, broken];
  assert.deepEqual(removalSheetFor('remove-worktree', projects, 'w2', null), { kind: 'removeWorktree', worktree: side });
  assert.deepEqual(removalSheetFor('remove-worktree', withBroken, 'w2', 'p2'), { kind: 'removeWorktree', worktree: side });
  assert.equal(removalSheetFor('remove-worktree', projects, 'w1', null), null);
  assert.equal(removalSheetFor('remove-worktree', projects, 'w3', null), null);
  assert.equal(removalSheetFor('remove-worktree', projects, null, 'p1'), null);
  assert.deepEqual(removalSheetFor('remove-project', projects, 'w1', null), { kind: 'removeProject', project: projects[0] });
  assert.deepEqual(removalSheetFor('remove-project', projects, 'w2', null), { kind: 'removeProject', project: projects[0] });
  assert.equal(removalSheetFor('remove-project', projects, 'w9', null), null);
  assert.equal(removalSheetFor('remove-project', projects, null, null), null);
  assert.deepEqual(removalSheetFor('remove-project', withBroken, null, 'p2'), { kind: 'removeProject', project: broken }, 'a project with no worktree to select is reached from its focused row');
  assert.deepEqual(removalSheetFor('remove-project', withBroken, 'w2', 'p2'), { kind: 'removeProject', project: broken }, 'the focused project row wins over the selection');
  assert.deepEqual(removalSheetFor('remove-project', withBroken, 'w2', 'p9'), { kind: 'removeProject', project: projects[0] });
  const { projectIdOfFocusedRow, sidebarFocusKey } = await import('../src/renderer/state/viewModel.ts');
  assert.equal(projectIdOfFocusedRow(sidebarFocusKey({ kind: 'project-toggle', projectId: 'p2' })), 'p2');
  assert.equal(projectIdOfFocusedRow(sidebarFocusKey({ kind: 'worktree', worktreeId: 'w2' })), null);
  assert.equal(projectIdOfFocusedRow(sidebarFocusKey({ kind: 'archived-toggle', projectId: 'p2' })), null);
  assert.equal(projectIdOfFocusedRow(sidebarFocusKey({ kind: 'add-project' })), null);
  assert.equal(projectIdOfFocusedRow(undefined), null);
  const app = (await import('node:fs')).readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("    } else if (command === 'remove-worktree' || command === 'remove-project') {\n      const removal = removalSheetFor(command, projects, selectedWorktreeId, projectIdOfFocusedRow((document.activeElement as HTMLElement | null)?.dataset.focusKey));\n      if (removal !== null) setSheet(removal);\n"));
});

test('a press on a disabled control keeps keyboard focus where it was', async () => {
  const { pressLandsOnDisabledControl } = await import('../src/renderer/state/focusLoss.ts');
  const inside = (disabledAncestor: object | null) => ({ closest: (selector: string) => (selector === ':disabled' ? disabledAncestor : null) });
  assert.equal(pressLandsOnDisabledControl(inside({})), true, 'the + button at the tab limit, or a glyph inside a disabled button');
  assert.equal(pressLandsOnDisabledControl(inside(null)), false, 'an enabled control takes focus as usual');
  assert.equal(pressLandsOnDisabledControl({}), false, 'the document itself has no closest');
  assert.equal(pressLandsOnDisabledControl(null), false);
  assert.ok(app.includes("      if (pressLandsOnDisabledControl(event.target as Element | null)) event.preventDefault();\n    };\n    document.addEventListener('pointerdown', keepFocus, true);\n    return () => document.removeEventListener('pointerdown', keepFocus, true);\n"));
  assert.ok(app.includes('  useFocusKeptOnDisabledPress();\n'));
});

test('an open tooltip takes Escape before the overlay side panel, wherever focus is', async () => {
  const { openPopoverTakesEscape } = await import('../src/renderer/state/focusLoss.ts');
  const page = (openPopover: object | null) => ({ querySelector: (selector: string) => (selector === ':popover-open' ? openPopover : null) });
  assert.equal(openPopoverTakesEscape(page({})), true);
  assert.equal(openPopoverTakesEscape(page(null)), false);
});

test('a panel change resets the shared scroll container before paint without remounting the tab buttons', () => {
  const panel = readFileSync(new URL('../src/renderer/components/PanelTabs.tsx', import.meta.url), 'utf8');
  assert.ok(panel.includes('useLayoutEffect(() => {\n    panelRef.current?.scrollTo({ top: 0 });\n  }, [active]);'));
  assert.doesNotMatch(panel, /key=\{active\}/);
});
