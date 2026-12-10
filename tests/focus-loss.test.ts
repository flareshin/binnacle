import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gateFocusAfterLoss, gateRegionsDrawn, leftWithFocus, overlayClosesOn } from '../src/renderer/state/focusLoss.ts';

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
  assert.ok(app.includes("    const drawn = gateRegionsDrawn(gateInColumn, gateExpanded);\n    if (!leftWithFocus(drawn, heldGateRegion.current, document.activeElement === document.body)) return;\n    heldGateRegion.current = null;\n    if (gateFocusAfterLoss(drawn) === 'rail-toggle') railToggle.current?.focus();\n    else document.getElementById(panelTabId(panelTab))?.focus();\n  }, [gateInColumn, gateExpanded, panelTab]);\n"));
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
