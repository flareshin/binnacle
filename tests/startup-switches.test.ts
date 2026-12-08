import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { REFUSED_SWITCHES, refusedSwitch } from '../src/main/startupSwitches.ts';

const APP = '/Applications/binnacle.app/Contents/MacOS/binnacle';
const noSwitch = () => false;

test('the refused switches are pinned', () => {
  assert.deepEqual(REFUSED_SWITCHES, [
    'remote-debugging-port',
    'remote-debugging-pipe',
    'remote-debugging-address',
    'inspect',
    'inspect-brk',
    'inspect-port',
    'remote-allow-origins',
    'js-flags',
    'load-extension',
    'disable-web-security',
  ]);
});

test('a plain launch, a macOS process serial number and an unrelated switch are not refused', () => {
  assert.equal(refusedSwitch([APP], noSwitch), null);
  assert.equal(refusedSwitch([APP, '-psn_0_12345'], noSwitch), null);
  assert.equal(refusedSwitch([APP, '--enable-logging', '--lang=en', 'remote-debugging-port'], noSwitch), null);
});

test('every refused switch is found as --name and as --name=value in argv', () => {
  for (const name of REFUSED_SWITCHES) {
    assert.equal(refusedSwitch([APP, `--${name}`], noSwitch), name, `--${name}`);
    assert.equal(refusedSwitch([APP, `--${name}=9222`], noSwitch), name, `--${name}=9222`);
  }
});

test('every refused switch is found through the command line callback when argv does not show it', () => {
  for (const name of REFUSED_SWITCHES) {
    assert.equal(refusedSwitch([APP], (asked) => asked === name), name, name);
  }
});

test('a switch that only starts like a refused one is named as itself, and the first refused switch in the list wins', () => {
  assert.equal(refusedSwitch([APP, '--inspect-brk=9229'], noSwitch), 'inspect-brk');
  assert.equal(refusedSwitch([APP, '--inspect-port=0'], noSwitch), 'inspect-port');
  assert.equal(refusedSwitch([APP, '--inspector'], noSwitch), null);
  assert.equal(refusedSwitch([APP, '--js-flags=--expose-gc', '--remote-debugging-port=9222'], noSwitch), 'remote-debugging-port');
});

test('a packaged app checks its switches before it takes the single-instance lock or starts anything', () => {
  const main = readFileSync(path.join(import.meta.dirname, '../src/main/index.ts'), 'utf8');
  const guard = main.indexOf('const refusedStartSwitch = app.isPackaged ? refusedSwitch(process.argv, (name) => app.commandLine.hasSwitch(name)) : null;');
  const exit = main.indexOf('  app.exit(1);\n} else if (app.requestSingleInstanceLock()) void main();');
  assert.ok(guard > 0 && exit > guard);
  assert.equal(main.indexOf('requestSingleInstanceLock'), exit + '  app.exit(1);\n} else if (app.'.length);
});

test('every refused switch is found with one leading dash too, as -name and as -name=value, which Chromium accepts on macOS', () => {
  for (const name of REFUSED_SWITCHES) {
    assert.equal(refusedSwitch([APP, `-${name}`], noSwitch), name, `-${name}`);
    assert.equal(refusedSwitch([APP, `-${name}=9222`], noSwitch), name, `-${name}=9222`);
  }
  assert.equal(refusedSwitch([APP, '-inspector'], noSwitch), null);
});
