import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { bringToFront, keepWindowBounds, readStoredBounds, restoredPlacement, windowBoundsFile, writeStoredBounds, type Rect } from '../src/main/windowBounds.ts';

const LAPTOP: Rect = { x: 0, y: 25, width: 1512, height: 920 };
const SECOND_SCREEN: Rect = { x: 1512, y: 0, width: 2560, height: 1415 };

class FakeWindow extends EventEmitter {
  bounds: Rect = { x: 10, y: 40, width: 1200, height: 800 };
  destroyed = false;
  getNormalBounds(): Rect {
    return this.bounds;
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
}

class FakeTimer {
  pending: (() => void) | null = null;
  delays: number[] = [];
  cleared = 0;
  set(run: () => void, delayMs: number): unknown {
    this.pending = run;
    this.delays.push(delayMs);
    return run;
  }
  clear(): void {
    this.pending = null;
    this.cleared++;
  }
  fire(): void {
    const run = this.pending;
    this.pending = null;
    run?.();
  }
}

test('a first launch, an unreadable file and a size under the minimum open at the default size with the position left to the system', () => {
  for (const stored of [undefined, null, 'x', [], {}, { x: 0, y: 30, width: '900', height: 700 }, { x: 0.5, y: 30, width: 900, height: 700 }, { x: 0, y: 30, width: 639, height: 700 }, { x: 0, y: 30, width: 900, height: 559 }]) {
    assert.deepEqual(restoredPlacement(stored, [LAPTOP]), { width: 1440, height: 900 });
  }
});

test('a stored window comes back where it was, on either screen', () => {
  assert.deepEqual(restoredPlacement({ x: 100, y: 60, width: 1000, height: 700 }, [LAPTOP]), { x: 100, y: 60, width: 1000, height: 700 });
  assert.deepEqual(restoredPlacement({ x: 1600, y: 20, width: 2000, height: 1200, extra: 1 }, [LAPTOP, SECOND_SCREEN]), { x: 1600, y: 20, width: 2000, height: 1200 });
});

test('a window whose title bar would not be reachable keeps its size and lets the system place it', () => {
  const sizeOnly = { width: 1000, height: 700 };
  assert.deepEqual(restoredPlacement({ x: 1600, y: 20, width: 1000, height: 700 }, [LAPTOP]), sizeOnly);
  assert.deepEqual(restoredPlacement({ x: 100, y: -200, width: 1000, height: 700 }, [LAPTOP]), sizeOnly);
  assert.deepEqual(restoredPlacement({ x: 100, y: 930, width: 1000, height: 700 }, [LAPTOP]), sizeOnly);
  assert.deepEqual(restoredPlacement({ x: -900, y: 60, width: 1000, height: 700 }, [LAPTOP]), sizeOnly);
  assert.deepEqual(restoredPlacement({ x: -880, y: 60, width: 1000, height: 700 }, [LAPTOP]), { x: -880, y: 60, width: 1000, height: 700 });
  assert.deepEqual(restoredPlacement({ x: 100, y: 60, width: 1000, height: 700 }, []), sizeOnly);
});

test('moving or resizing saves once after the window has been still, and closing saves at once', () => {
  const window = new FakeWindow();
  const timer = new FakeTimer();
  const saved: Rect[] = [];
  keepWindowBounds(window, (bounds) => saved.push({ ...bounds }), timer);
  window.emit('resize');
  window.emit('move');
  window.emit('resize');
  assert.deepEqual(saved, []);
  assert.deepEqual(timer.delays, [400, 400, 400]);
  assert.equal(timer.cleared, 2);
  window.bounds = { x: 20, y: 50, width: 1300, height: 820 };
  timer.fire();
  assert.deepEqual(saved, [{ x: 20, y: 50, width: 1300, height: 820 }]);
  window.emit('move');
  window.bounds = { x: 30, y: 60, width: 1300, height: 820 };
  window.emit('close');
  assert.deepEqual(saved[1], { x: 30, y: 60, width: 1300, height: 820 });
  assert.equal(timer.pending, null);
  assert.equal(saved.length, 2);
});

test('a window that is already destroyed when the wait ends is not read', () => {
  const window = new FakeWindow();
  const timer = new FakeTimer();
  const saved: Rect[] = [];
  keepWindowBounds(window, (bounds) => saved.push(bounds), timer);
  window.emit('resize');
  window.destroyed = true;
  timer.fire();
  assert.deepEqual(saved, []);
});

test('the bounds are written as four numbers and read back; a broken file reads as nothing', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'binnacle-bounds-'));
  const file = windowBoundsFile(dir);
  assert.equal(file, path.join(dir, 'window.json'));
  assert.equal(readStoredBounds(file), undefined);
  writeStoredBounds(file, { x: 5, y: 40, width: 1000, height: 700 });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { x: 5, y: 40, width: 1000, height: 700 });
  assert.deepEqual(restoredPlacement(readStoredBounds(file), [LAPTOP]), { x: 5, y: 40, width: 1000, height: 700 });
  writeFileSync(file, '{ not json');
  assert.equal(readStoredBounds(file), undefined);
});

test('the main window opens at the remembered place, keeps it saved, and a second launch brings it forward', () => {
  const main = readFileSync(path.join(import.meta.dirname, '../src/main/index.ts'), 'utf8');
  assert.ok(main.includes('    ...restoredPlacement(\n      readStoredBounds(boundsFile),\n      screen.getAllDisplays().map((display) => display.workArea),\n    ),\n    minWidth: MIN_WINDOW_SIZE.width,\n    minHeight: MIN_WINDOW_SIZE.height,\n'));
  assert.ok(main.includes('  keepWindowBounds(window, (bounds) => saveWindowBounds(boundsFile, bounds, log), {'));
  assert.ok(main.includes("  app.on('second-instance', () => {\n    if (window) bringToFront(window);\n  });"));
});

test('a second launch brings the one window forward, out of the Dock when it was minimized', () => {
  const calls: string[] = [];
  const fake = (minimized: boolean) => ({ isMinimized: () => minimized, restore: () => calls.push('restore'), show: () => calls.push('show'), focus: () => calls.push('focus') });
  bringToFront(fake(true));
  assert.deepEqual(calls, ['restore', 'show', 'focus']);
  calls.length = 0;
  bringToFront(fake(false));
  assert.deepEqual(calls, ['show', 'focus']);
});
