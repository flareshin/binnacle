import type { Logger } from './log.ts';

export interface PermissionSession {
  setPermissionRequestHandler(handler: (webContents: unknown, permission: string, callback: (granted: boolean) => void) => void): void;
  setPermissionCheckHandler(handler: (webContents: unknown, permission: string) => boolean): void;
  setDevicePermissionHandler(handler: (details: { deviceType: string }) => boolean): void;
}

export function denyEveryPermission(session: PermissionSession, log: Logger): void {
  session.setPermissionRequestHandler((_webContents, permission, callback) => {
    log('permission.denied', { permission });
    callback(false);
  });
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler((details) => {
    log('permission.device_denied', { deviceType: details.deviceType });
    return false;
  });
}
