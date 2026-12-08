import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { denyEveryPermission, type PermissionSession } from '../src/main/permissions.ts';

const ASKED = ['clipboard-read', 'clipboard-sanitized-write', 'media', 'notifications', 'geolocation', 'openExternal', 'fullscreen', 'hid', 'usb', 'serial', 'unknown'];

function fakeSession() {
  const handlers: Partial<{ request: Parameters<PermissionSession['setPermissionRequestHandler']>[0]; check: Parameters<PermissionSession['setPermissionCheckHandler']>[0]; device: Parameters<PermissionSession['setDevicePermissionHandler']>[0] }> = {};
  const session: PermissionSession = {
    setPermissionRequestHandler: (handler) => void (handlers.request = handler),
    setPermissionCheckHandler: (handler) => void (handlers.check = handler),
    setDevicePermissionHandler: (handler) => void (handlers.device = handler),
  };
  return { session, handlers };
}

test('every permission request, permission check and device request is denied, the clipboard ones included', () => {
  const { session, handlers } = fakeSession();
  const logged: Array<[string, Record<string, unknown> | undefined]> = [];
  denyEveryPermission(session, (event, fields) => logged.push([event, fields]));
  assert.ok(handlers.request && handlers.check && handlers.device);
  for (const permission of ASKED) {
    const answers: boolean[] = [];
    handlers.request(null, permission, (granted) => answers.push(granted));
    assert.deepEqual(answers, [false], permission);
    assert.equal(handlers.check(null, permission), false, permission);
  }
  assert.equal(handlers.device({ deviceType: 'usb' }), false);
  assert.equal(handlers.device({ deviceType: 'hid' }), false);
  assert.deepEqual(logged[0], ['permission.denied', { permission: 'clipboard-read' }]);
  assert.equal(logged.length, ASKED.length + 2);
});

test('main sets the three handlers on the default session before the window opens', () => {
  const main = readFileSync(path.join(import.meta.dirname, '../src/main/index.ts'), 'utf8');
  const setAt = main.indexOf('denyEveryPermission(electronSession.defaultSession, log);');
  assert.ok(setAt > 0);
  assert.ok(setAt < main.indexOf('createWindow(log, dataDir)'));
});
