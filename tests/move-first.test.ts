import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { startsFromHere, type MoveFirstPrompt } from '../src/main/moveFirst.ts';
import { updatePlace } from '../src/main/update/electronUpdater.ts';

const APPLICATIONS = '/Applications/binnacle.app/Contents/MacOS/binnacle';
const DISK_IMAGE = '/Volumes/binnacle 0.1.0/binnacle.app/Contents/MacOS/binnacle';
const TRANSLOCATED = '/private/var/folders/x/T/AppTranslocation/1234/d/binnacle.app/Contents/MacOS/binnacle';

async function startFrom(executable: string, options: { packaged?: boolean; writable?: boolean; answer?: () => Promise<number> } = {}) {
  const asked: MoveFirstPrompt[] = [];
  const logged: unknown[] = [];
  const starts = await startsFromHere(updatePlace(options.packaged ?? true, executable, () => options.writable ?? true), {
    ask: (prompt) => {
      asked.push(prompt);
      return options.answer?.() ?? Promise.resolve(prompt.defaultId);
    },
    log: (event, fields) => logged.push([event, fields]),
  });
  return { starts, asked, logged };
}

test('a copy opened from the disk image, or moved aside by macOS, asks to be moved to Applications and quits on Return, with no button on Escape because macOS gives a button one key', async () => {
  for (const [executable, reason] of [[DISK_IMAGE, 'on_a_volume'], [TRANSLOCATED, 'translocated']] as const) {
    const { starts, asked, logged } = await startFrom(executable);
    assert.equal(starts, false);
    assert.deepEqual(asked, [{
      type: 'info',
      buttons: ['Quit', 'Continue Anyway'],
      defaultId: 0,
      cancelId: -1,
      message: 'Move binnacle to Applications first',
      detail: 'This copy is not in your Applications folder yet. Quit, drag binnacle to Applications, then open it from there.',
    }]);
    assert.deepEqual(logged, [['app.move_first', { reason, starts: false }]]);
  }
});

test('Continue Anyway starts the copy where it is', async () => {
  const { starts, asked } = await startFrom(DISK_IMAGE, { answer: () => Promise.resolve(1) });
  assert.equal(asked.length, 1);
  assert.equal(starts, true);
});

test('an installed copy, one in a folder that cannot be written and a development build start without a question', async () => {
  for (const started of [await startFrom(APPLICATIONS), await startFrom(APPLICATIONS, { writable: false }), await startFrom(DISK_IMAGE, { packaged: false })]) {
    assert.equal(started.starts, true);
    assert.deepEqual(started.asked, []);
    assert.deepEqual(started.logged, []);
  }
});

test('a question that cannot be shown does not keep binnacle from starting', async () => {
  const { starts, logged } = await startFrom(DISK_IMAGE, { answer: () => Promise.reject(new Error('no screen')) });
  assert.equal(starts, true);
  assert.deepEqual(logged, [['app.move_first_failed', { reason: 'on_a_volume', message: 'no screen' }]]);
});

test('the question comes before the window opens and the services start', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  const asks = main.indexOf('await startsFromHere(');
  assert.ok(asks > 0);
  assert.match(main.slice(asks), /^[^\n]+\{\n    app\.quit\(\);\n    return;\n  \}/);
  for (const later of ['= createWindow(log', '= startServices(dataDir']) assert.ok(main.indexOf(later) > asks, later);
});
