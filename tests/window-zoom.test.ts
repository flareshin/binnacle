import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { ACTUAL_SIZE_LEVEL, MAX_ZOOM_LEVEL, MIN_ZOOM_LEVEL, resetZoomOnFirstLoad, zoomLevelAfter, zoomMainWindow, type ZoomableContents } from '../src/main/windowZoom.ts';

test('Zoom In and Zoom Out move half a level and stop at three levels either way; Actual Size goes back to zero', () => {
  assert.equal(zoomLevelAfter(0, 'in'), 0.5);
  assert.equal(zoomLevelAfter(0.5, 'out'), 0);
  assert.equal(zoomLevelAfter(0, 'out'), -0.5);
  assert.equal(zoomLevelAfter(2.5, 'in'), 3);
  assert.equal(zoomLevelAfter(3, 'in'), 3);
  assert.equal(zoomLevelAfter(-3, 'out'), -3);
  assert.equal(zoomLevelAfter(2, 'reset'), 0);
  assert.equal(ACTUAL_SIZE_LEVEL, 0);
  assert.deepEqual([MIN_ZOOM_LEVEL, MAX_ZOOM_LEVEL], [-3, 3]);
});

test('a level that is not a number reads as actual size', () => {
  assert.equal(zoomLevelAfter(Number.NaN, 'in'), 0);
  assert.equal(zoomLevelAfter(Number.POSITIVE_INFINITY, 'out'), 0);
});

class FakeContents implements ZoomableContents {
  level: number;
  set: number[] = [];
  firstLoad: (() => void) | null = null;
  constructor(level: number) {
    this.level = level;
  }
  getZoomLevel(): number {
    return this.level;
  }
  setZoomLevel(level: number): void {
    this.set.push(level);
    this.level = level;
  }
  once(event: 'did-finish-load', listener: () => void): void {
    assert.equal(event, 'did-finish-load');
    this.firstLoad = listener;
  }
}

test('a zoom menu item sets the main window to the next level and logs it; with no window it does nothing', () => {
  const logged: Array<[string, unknown]> = [];
  const log = (event: string, fields?: Record<string, unknown>) => void logged.push([event, fields]);
  const contents = new FakeContents(2.5);
  zoomMainWindow({ webContents: contents }, 'in', log);
  zoomMainWindow({ webContents: contents }, 'in', log);
  zoomMainWindow({ webContents: contents }, 'reset', log);
  assert.deepEqual(contents.set, [3, 3, 0]);
  assert.deepEqual(logged, [
    ['window.zoom', { step: 'in', level: 3 }],
    ['window.zoom', { step: 'in', level: 3 }],
    ['window.zoom', { step: 'reset', level: 0 }],
  ]);
  zoomMainWindow(null, 'out', log);
  assert.equal(logged.length, 3);
});

test('a new main window starts at actual size once its first page has loaded, whatever level its origin kept', () => {
  const contents = new FakeContents(2);
  resetZoomOnFirstLoad(contents);
  assert.deepEqual(contents.set, []);
  contents.firstLoad!();
  assert.deepEqual(contents.set, [ACTUAL_SIZE_LEVEL]);
  assert.equal(contents.getZoomLevel(), 0);
});

test('the main window is set to actual size where it is created, and the zoom items use the tested function', async () => {
  const index = (await import('node:fs')).readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  assert.match(index, /const window = new BrowserWindow\(\{[\s\S]*?\n  \}\);\n  keepWindowBackgroundInTheme\(window, nativeTheme\);\n  const contents = window\.webContents;\n  resetZoomOnFirstLoad\(contents\);\n/);
  assert.match(index, /zoom: \(step\) => zoomMainWindow\(currentWindow\(\), step, log\),/);
  assert.doesNotMatch(index, /function zoomMainWindow/);
});

class EmittingContents extends EventEmitter implements ZoomableContents {
  level: number;
  constructor(level: number) {
    super();
    this.level = level;
  }
  getZoomLevel(): number {
    return this.level;
  }
  setZoomLevel(level: number): void {
    this.level = level;
  }
}

test('a reload keeps the level the owner chose: only the first finished load resets it', () => {
  const contents = new EmittingContents(2);
  resetZoomOnFirstLoad(contents);
  contents.emit('did-finish-load');
  assert.equal(contents.getZoomLevel(), ACTUAL_SIZE_LEVEL);
  contents.setZoomLevel(1.5);
  contents.emit('did-finish-load');
  assert.equal(contents.getZoomLevel(), 1.5);
});
