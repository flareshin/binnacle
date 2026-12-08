import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTUAL_SIZE_LEVEL, MAX_ZOOM_LEVEL, MIN_ZOOM_LEVEL, zoomLevelAfter } from '../src/main/windowZoom.ts';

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
